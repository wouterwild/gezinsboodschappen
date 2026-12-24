// De bonfoto lezen: eerst OpenAI (betaald, direct beschikbaar), dan Google als achtervang.

const VRAAG =
  "Je krijgt een foto van een Nederlandse kassabon. Geef ALLEEN JSON terug, niets eromheen, in deze vorm: " +
  '{"winkel":"naam of null","datum":"YYYY-MM-DD of null","totaal_bon":0.00,"regels":[{"naam":"productnaam zoals op de bon","aantal":1,"prijs":0.00}]} ' +
  "\n\nHOE EEN NEDERLANDSE KASSABON IS OPGEBOUWD:\n" +
  "- Bovenaan staat de winkelnaam en vaak het filiaal en adres. Daaruit haal je de winkelnaam.\n" +
  "- Daarna een kop met OMSCHRIJVING (of ARTIKEL/BENAMING) en EUR of BEDRAG. Links de productnaam, rechts het bedrag.\n" +
  "- Achter een bedrag staat soms een letter: B = 9% btw (eten), A = 21% btw (huishouden, drank met alcohol). Die letter hoort NIET bij de prijs.\n" +
  "- Aantallen: staat er '2 x 0,89' of '2 st' of 'x2', dan zijn er twee stuks. Het bedrag achter de regel is dan het totaal van die regel, " +
  "dus de prijs per stuk is dat bedrag gedeeld door het aantal. Twijfel je? Zet aantal 1 en de prijs zoals op de bon.\n" +
  "- Onder de producten staat Aantal of Aantal artikelen, dan Totaal of Te betalen, soms met een tweede regel eronder met hetzelfde bedrag.\n" +
  "- Betaalwijze (PIN, bankpas, contant), wisselgeld, Merchant, Terminal, Periode en Transactie zijn GEEN producten.\n" +
  "- Kortingen kunnen per regel staan (met een minteken of 'korting' erachter) of als apart blok onderaan. " +
  "Neem ELKE korting op als eigen regel met een NEGATIEF bedrag, zodat hij van het totaal afgaat.\n" +
  "- Statiegeld, emballage, airmiles, spaarzegels en 'coins' staan er vaak los bij. Statiegeld dat je betaalt is een regel; " +
  "statiegeld dat je terugkrijgt of een korting is negatief.\n" +
  "- Sommige winkels (Lidl, Aldi) zetten geen streepjes tussen de kolommen, maar wel de bedragen in een rechterkolom.\n" +
  "- De klantversie van de bon (Kopie kaarthouder) is hetzelfde als de kassabon; lees hem één keer, niet dubbel.\n" +
  "\nTOTAAL: zet het bedrag dat op de bon onder Totaal of Te betalen staat in het veld totaal_bon. " +
  "Tel daarna je eigen regels op. Kom je niet op dat bedrag uit, kijk dan wat je mist: een regel die je oversloeg, " +
  "een aantal dat je verkeerd las, of een korting die je vergat. Herstel het en geef pas daarna je antwoord. " +
  "Klopt het bedrag niet precies door afronding, dan is dat goed.\n" +
  "DATUM: zoek de aankoopdatum en geef die als YYYY-MM-DD. Let op de Nederlandse volgorde: 03-04-2026 is 3 april 2026 " +
  "(dag-maand-jaar), niet 4 maart. Bij twijfel over de datum: null.\n" +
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
  const som = (bon.regels || []).reduce((a, r) => a + (Number(r.prijs) || 0) * (Number(r.aantal) || 1), 0);
  const opgave = Number(bon.totaal_bon) || null;
  return {
    winkel: bon.winkel || null,
    datum: bon.datum || null,
    totaal_bon: opgave,
    som_regels: Math.round(som * 100) / 100,
    klopt: opgave ? Math.abs(som - opgave) < 0.05 : null,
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
