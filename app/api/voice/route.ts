import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { PROMPT } from "@/lib/prompt";

export const maxDuration = 30; // Vercel timeout (seconds)

const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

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
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: (file.type || "audio/webm").split(";")[0], data } },
            { text: PROMPT },
          ],
        },
      ],
      config: { responseMimeType: "application/json" },
    });

    const parsed = Result.parse(JSON.parse(res.text ?? "{}"));
    return Response.json(parsed);
  } catch (e) {
    console.error(e);
    return Response.json({ error: "Could not understand audio" }, { status: 500 });
  }
}