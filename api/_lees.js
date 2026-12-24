// De bonfoto lezen: eerst OpenAI (betaald, direct beschikbaar), dan Google als achtervang.

const VRAAG =
  "Je krijgt een foto van een Nederlandse kassabon. Geef ALLEEN JSON terug, niets eromheen, in deze vorm: " +
  '{"winkel":"naam of null","datum":"YYYY-MM-DD of null","regels":[{"naam":"productnaam zoals op de bon","aantal":1,"prijs":0.00}]} ' +
  "prijs is de prijs per stuk in euro's. Laat subtotaal, btw, wisselgeld, pin en totaalregels weg. " +
  "KORTINGEN: staat er een regel met korting, voordeel, actie, aanbieding, airmiles, statiegeld of een bedrag met een minteken " +
  "ervoor, neem die dan op als eigen regel met een NEGATIEF bedrag, zodat het van het totaal afgaat. " +
  "DATUM: zoek de datum van de aankoop op de bon en geef die als YYYY-MM-DD. Let op de Nederlandse volgorde: 03-04-2026 is " +
  "3 april 2026 (dag-maand-jaar), niet 4 maart. Bij twijfel over de datum: null. " +
  "Rond geen prijzen af en verzin niets dat niet op de bon staat.";

const wacht = (ms) => new Promise((k) => setTimeout(k, ms));

// ---- OpenAI ----
async function bijOpenAI(base64, mime) {
  const sleutel = (process.env.OPENAI_API_KEY || "").trim();
  if (!sleutel) throw new Error("geen OpenAI-sleutel");
  const r = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + sleutel },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          { type: "text", text: VRAAG },
          { type: "image_url", image_url: { url: "data:" + mime + ";base64," + base64 } },
        ],
      }],
    }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error("OpenAI (" + r.status + "): " + t.slice(0, 200));
  return JSON.parse(t).choices[0].message.content;
}

// ---- Google ----
async function bijGoogle(base64, mime, model) {
  const sleutel = (process.env.GOOGLE_AI_KEY || "").trim();
  if (!sleutel) throw new Error("geen Google-sleutel");
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": sleutel },
    body: JSON.stringify({
      contents: [{ parts: [{ text: VRAAG }, { inline_data: { mime_type: mime, data: base64 } }] }],
      generationConfig: { responseMimeType: "application/json" },
    }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error("Google " + model + " (" + r.status + "): " + t.slice(0, 200));
  const j = JSON.parse(t);
  return j.candidates[0].content.parts.map((p) => p.text || "").join("");
}

function netjes(tekst) {
  const bon = JSON.parse(tekst);
  return {
    winkel: bon.winkel || null,
    datum: bon.datum || null,
    regels: (bon.regels || [])
      .map((r) => ({ naam: String(r.naam || "").trim(), prijs: Number(r.prijs) || 0, aantal: Number(r.aantal) || 1 }))
      .filter((r) => r.naam.length > 0),
  };
}

export async function lees(d) {
  const base64 = d.base64;
  const mime = d.mime || "image/jpeg";
  if (!base64) return { fout: "Geen foto meegestuurd." };

  // twee snelle pogingen bij OpenAI, dan Google als achtervang
  const pogingen = [
    ["OpenAI", () => bijOpenAI(base64, mime)],
    ["OpenAI", () => bijOpenAI(base64, mime)],
    ["Google 3.8 Flash", () => bijGoogle(base64, mime, "gemini-3.8-flash")],
    ["Google 3.5 Flash Lite", () => bijGoogle(base64, mime, "gemini-3.5-flash-lite")],
  ];

  const fouten = [];
  for (let i = 0; i < pogingen.length; i++) {
    const [naam, doen] = pogingen[i];
    try {
      const uit = netjes(await doen());
      if (uit.regels.length) return uit;
      fouten.push(naam + ": geen regels gelezen");
    } catch (e) {
      fouten.push(e.message);
    }
    await wacht(400 + i * 300);
  }

  return {
    fout: "De AI kon de bon niet lezen. Probeer het nog eens, of vul de regels hieronder met de hand in.",
    detail: fouten.join(" | ").slice(0, 400),
  };
}
