export function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("0092")) d = d.slice(2);
  else if (d.startsWith("0")) d = "92" + d.slice(1);
  return /^923\d{9}$/.test(d) ? d : null; // 03001234567 -> 923001234567
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
  return dp[a.length][b.length];
}

export function closestName(name: string, existing: string[]): string | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const limit = n.length <= 4 ? 1 : 2;
  let best: string | null = null;
  let bestD = limit + 1;
  for (const e of existing) {
    const el = e.toLowerCase();
    if (el === n) return null;
    const d = distance(n, el);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best;
}