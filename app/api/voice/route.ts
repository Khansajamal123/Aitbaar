import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { PROMPT } from "@/lib/prompt";

export const maxDuration = 30; // Vercel timeout (seconds)

const DEFAULT_MODELS = ["gemini-3.5-flash-lite"];

function getModelCandidates() {
  const configured = process.env.GEMINI_MODEL?.trim();
  return [...new Set([configured || DEFAULT_MODELS[0], ...DEFAULT_MODELS].filter(Boolean))];
}

function getErrorStatus(error: unknown) {
  if (!(error instanceof Error)) return undefined;
  const status = (error as Error & { status?: number }).status;
  if (typeof status === "number") return status;
  const match = error.message.match(/\b(?:status|code)\D*(429|503)\b/i);
  return match ? Number(match[1]) : undefined;
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateContent(ai: GoogleGenAI, model: string, data: string, mimeType: string) {
  return ai.models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType, data } },
          { text: PROMPT },
        ],
      },
    ],
    config: { responseMimeType: "application/json" },
  });
}

const Result = z.object({
  transcript: z.string(),
  entries: z.array(
    z.object({
      customer: z.string().min(1),
      type: z.enum(["udhaar", "payment"]),
      amount: z.number().positive(),
      items: z.string().nullable().optional(),
      confidence: z.number().min(0).max(1),
    })
  ),
});

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      { error: "Server is missing GEMINI_API_KEY. Add it to the deployment environment." },
      { status: 503 }
    );
  }

  try {
    const form = await req.formData();
    const file = form.get("audio");
    if (!(file instanceof File)) {
      return Response.json({ error: "No audio file was provided" }, { status: 400 });
    }

    if (file.size > 4 * 1024 * 1024) {
      return Response.json(
        { error: "Recording bohat lambi hai, chhoti karein" },
        { status: 413 }
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const data = Buffer.from(await file.arrayBuffer()).toString("base64");
    const mimeType = (file.type || "audio/webm").split(";")[0];
    let res: Awaited<ReturnType<typeof generateContent>> | undefined;
    let lastError: unknown;

    for (const model of getModelCandidates()) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await generateContent(ai, model, data, mimeType);
          break;
        } catch (error) {
          lastError = error;
          const status = getErrorStatus(error);
          if ((status === 503 || status === 429) && attempt === 0) {
            await sleep(500);
            continue;
          }
          break;
        }
      }
      if (res) break;
    }

    if (!res) {
      throw lastError instanceof Error
        ? lastError
        : new Error("Gemini is temporarily unavailable");
    }

    const parsed = Result.parse(JSON.parse(res.text ?? "{}"));
    return Response.json(parsed);
  } catch (e) {
    console.error(e);
    const status = getErrorStatus(e);
    if (status === 503 || status === 429) {
      return Response.json(
        { error: "AI model abhi busy hai. Thori der baad dobara koshish karein." },
        { status: 503 }
      );
    }
    return Response.json(
      { error: "Could not understand audio: " + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    );
  }
}