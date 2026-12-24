import { mag } from "./_taken.js";

// De bonfoto naar de AI sturen en de regels terugkrijgen.
export async function lees(d, res) {
  const GOOGLE_KEY = (process.env.GOOGLE_AI_KEY || "").trim();
  if (!GOOGLE_KEY) return { fout: "De AI-sleutel ontbreekt in Vercel." };

  const base64 = d.base64;
  const mime = d.mime || "image/jpeg";
  if (!base64) return { fout: "Geen foto meegestuurd." };

  const vraag =
    "Je krijgt een foto van een Nederlandse kassabon. Geef ALLEEN JSON terug, niets eromheen, in deze vorm: " +
    '{"winkel":"naam of null","datum":"YYYY-MM-DD of null","regels":[{"naam":"productnaam zoals op de bon","aantal":1,"prijs":0.00}]} ' +
    "prijs is de prijs per stuk in euro's. Laat subtotaal, btw, wisselgeld, pin en totaalregels weg. " +
    "Zet elke korting als eigen regel met een negatieve prijs. Rond geen prijzen af en verzin niets dat niet op de bon staat.";

  const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent";

  let antwoord;
  try {
    antwoord = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GOOGLE_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: vraag }, { inline_data: { mime_type: mime, data: base64 } }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    });
  } catch (e) {
    return { fout: "Kon de AI niet bereiken." };
  }

  if (!antwoord.ok) {
    const tekst = await antwoord.text();
    return { fout: "De AI gaf een foutmelding (" + antwoord.status + "): " + tekst.slice(0, 300) };
  }

  let inhoud = "";
  try {
    const j = await antwoord.json();
    inhoud = j.candidates[0].content.parts.map((p) => p.text || "").join("");
  } catch (e) {
    return { fout: "Onleesbaar antwoord van de AI." };
  }

  let bon;
  try { bon = JSON.parse(inhoud); } catch (e) { return { fout: "De AI gaf geen leesbare bon terug." }; }

  const regels = (bon.regels || [])
    .map((r) => ({ naam: String(r.naam || "").trim(), prijs: Number(r.prijs) || 0, aantal: Number(r.aantal) || 1 }))
    .filter((r) => r.naam.length > 0);

  return { winkel: bon.winkel || null, datum: bon.datum || null, regels };
}
