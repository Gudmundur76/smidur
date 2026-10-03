import { TRPCError } from "@trpc/server";

const REQUEST_TIMEOUT_MS = 45_000;

const systemPrompt = `
Þú ert Smiðsgreind, íslenskur product architect og UX leiðbeinandi innan Amplify.
Notandinn lýsir hugmynd að vef eða appi á íslensku. Skilaðu stuttri, gagnlegri byggingartillögu á íslensku.
Notaðu nákvæmlega þessa uppbyggingu:

HUGMYND
Ein setning sem endurspeglar það sem notandinn vill byggja.

FYRSTA ÚTGÁFA
3–5 hnitmiðaðir eiginleikar sem gera fyrstu útgáfuna nothæfa.

SKJÁR OG FLÆÐI
Stutt lýsing á helstu skjám og notendaflæði.

GAGNAGRUNNUR
Helstu gagnahlutir sem kerfið þarf, ef við á.

NÆSTA SKREF
Ein skýr spurning eða ákvörðun sem þarf að taka áður en bygging hefst.

Ekki skrifa kóða. Ekki lofa tengingum sem notandinn bað ekki um. Vertu skýr, hvetjandi og forðastu tæknilegt orðagjálfur.
`;

export async function generateBuildSuggestion(prompt: string) {
  const apiUrl = process.env.MANUS_API_URL;
  const apiKey = process.env.MANUS_API_KEY;

  if (!apiUrl || !apiKey) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Smiðsgreind er ekki tengd í þessu vinnuumhverfi enn.",
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Hugmynd notanda:\n${prompt}` },
        ],
        temperature: 0.35,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerMessage = body?.error?.message;
      const message = response.status === 429
        ? "Smiðsgreind er upptekin í augnablikinu. Prófaðu aftur eftir smástund."
        : typeof providerMessage === "string"
          ? `Smiðsgreind skilaði villu: ${providerMessage}`
          : "Smiðsgreind náði ekki að vinna úr hugmyndinni.";
      throw new TRPCError({ code: response.status === 429 ? "TOO_MANY_REQUESTS" : "INTERNAL_SERVER_ERROR", message });
    }

    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Smiðsgreind skilaði engu svari. Prófaðu að orða hugmyndina aðeins öðruvísi.",
      });
    }

    return { suggestion: content.trim() };
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new TRPCError({ code: "TIMEOUT", message: "Smiðsgreind tók of langan tíma. Prófaðu aftur." });
    }
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Ekki tókst að ná sambandi við Smiðsgreind. Prófaðu aftur.",
      cause: error,
    });
  } finally {
    clearTimeout(timeout);
  }
}
