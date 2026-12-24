// De bonfoto lezen: eerst OpenAI (betaald, direct beschikbaar), dan Google als achtervang.

// Stap 1: alleen de producten, zonder kortingen. Stap 2: de kortingen apart.
const VRAAG = [
  "Je krijgt een foto van een Nederlandse kassabon. Er zijn TWEE lijsten nodig. Geef ALLEEN JSON terug, niets eromheen:",
  '{"winkel":"naam of null","datum":"YYYY-MM-DD of null","aantal_bon":0,"totaal_bon":0.00,',
  '"producten":[{"naam":"productnaam","aantal":1,"prijs":0.00,"regelbedrag":0.00,"twijfel":false}],',
  '"kortingen":[{"naam":"waar de korting bij hoort","bedrag":0.00}]}',
  "",
  "LIJST 1 - PRODUCTEN: alles wat je betaalt, zonder de kortingen.",
  "Elke regel van de bon waar een positief bedrag rechts staat, komt hier in.",
  "Links staat de omschrijving, dan een aantal, dan HELEMAAL RECHTS het bedrag in EUR.",
  "Het bedrag helemaal rechts is het bedrag van die hele regel; dat is regelbedrag.",
  "aantal en prijs vul je zo in: staat er '3 x 4,79' en rechts 14,37, dan aantal 3 en prijs 4.79 (prijs per stuk).",
  "Staat er geen aantal voor de regel, dan aantal 1 en de prijs is het bedrag rechts.",
  "Staat er '2 x 0,82' en rechts 1,64, dan aantal 2 en prijs 0,82.",
  "LET OP: een getal in de productnaam is geen aantal. 'Tissuedoos 3 laags' is een product met 3 laags in de naam.",
  "Neem dan aantal 1 en het bedrag rechts als prijs.",
  "twijfel is true als je over die regel zelf niet zeker bent. Anders false.",
  "Reken na: aantal x prijs moet het regelbedrag zijn. Klopt dat niet, neem dan het regelbedrag als waarheid.",
  "",
  "LIJST 2 - KORTINGEN: elke regel met een korting of een negatief bedrag.",
  "Dat zijn regels met woorden als korting, Lidl Plus korting, In prijs verlaagd, voordeel, actie, airmiles, statiegeld terug,",
  "of een bedrag met een minteken ervoor. Zet het bedrag er ZONDER minteken in, dus 1.60 in plaats van -1.60.",
  "Laat deze regels NIET in de productenlijst terugkomen; ze horen alleen hier.",
  "",
  "WAT GEEN PRODUCT IS EN GEEN KORTING: OMSCHRIJVING (de kop), Aantal, Totaal, Te betalen, Bankpas, PIN, contant,",
  "wisselgeld, Merchant, Terminal, Periode, Transactie, Kopie kaarthouder en btw-regels. Sla die over.",
  "Een B of A achter een bedrag is het btw-tarief, geen prijs.",
  "",
  "aantal_bon: onderaan staat vaak het aantal artikelen dat je kocht, bijvoorbeeld 'Aantal 20 art.' of '20 artikelen'.",
  "Zet dat getal in aantal_bon. Staat het er niet, zet dan 0.",
  "TELCONTROLE, doe dit voordat je antwoordt:",
  "1. Tel het aantal stuks in je productenlijst bij elkaar op: elke keer dat je aantal 3 hebt, telt dat voor 3.",
  "2. Vergelijk dat met aantal_bon. Klopt het niet, dan ben je regels kwijt of heb je een aantal verkeerd.",
  "3. Ga dan de bon opnieuw regel voor regel af, van boven naar beneden, en vul aan wat je miste.",
  "   Let op regels die makkelijk overgeslagen worden: 'In prijs verlaagd', 'Kruidenboter', losse kleine bedragen,",
  "   en regels met een eigen naam tussen de rest.",
  "totaal_bon: het bedrag achter Totaal of Te betalen.",
  "Controleer ook: alle producten bij elkaar, daar de kortingen van af, moet totaal_bon zijn.",
  "DATUM: de aankoopdatum als YYYY-MM-DD. Nederlands: 03-04-2026 is 3 april 2026 (dag-maand-jaar), niet 4 maart.",
  "Rond geen prijzen af en verzin niets dat niet op de bon staat.",
].join("\n");

const wacht = (ms) => new Promise((k) => setTimeout(k, ms));

// ---- OpenAI ----
async function bijOpenAI(base64, mime, vraag) {
  vraag = vraag || VRAAG;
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
          { type: "text", text: vraag },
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
async function bijGoogle(base64, mime, model, vraag) {
  vraag = vraag || VRAAG;
  const sleutel = (process.env.GOOGLE_AI_KEY || "").trim();
  if (!sleutel) throw new Error("geen Google-sleutel");
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": sleutel },
    body: JSON.stringify({
      contents: [{ parts: [{ text: vraag }, { inline_data: { mime_type: mime, data: base64 } }] }],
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

  // de producten: alles wat je betaalt, zonder kortingen
  const bron = Array.isArray(bon.producten) ? bon.producten : (bon.regels || []);
  const producten = bron
    .map((r) => ({
      naam: String(r.naam || "").trim(),
      prijs: Number(r.prijs) || 0,
      aantal: Number(r.aantal) || 1,
    }))
    .filter((r) => r.naam.length > 0);

  const regelbedragen = bron.map((r) => (r.regelbedrag === undefined || r.regelbedrag === null ? null : Number(r.regelbedrag)));
  const twijfels = bron.map((r) => r.twijfel === true);

  // de kortingen: een eigen lijst, als min-regels
  const kortingen = (bon.kortingen || [])
    .map((k) => ({ naam: String(k.naam || "korting").trim() || "korting", bedrag: Math.abs(Number(k.bedrag) || 0) }))
    .filter((k) => k.bedrag > 0);

  const bruto = producten.reduce((a, r) => a + r.prijs * r.aantal, 0);
  const kortingSom = kortingen.reduce((a, k) => a + k.bedrag, 0);
  const netto = Math.round((bruto - kortingSom) * 100) / 100;
  const opgave = Number(bon.totaal_bon) || null;

  return {
    winkel: bon.winkel || null,
    datum: bon.datum || null,
    totaal_bon: opgave,
    brutobedrag: Math.round(bruto * 100) / 100,
    kortingbedrag: Math.round(kortingSom * 100) / 100,
    som_regels: netto,
    klopt: opgave ? Math.abs(netto - opgave) < 0.06 : null,
    regels: producten.concat(kortingen.map((k) => ({ naam: k.naam, prijs: -k.bedrag, aantal: 1, korting: true }))),
    regelbedragen: regelbedragen.concat(kortingen.map(() => null)),
    twijfels: twijfels.concat(kortingen.map(() => false)),
  };
}

// tweede poging: met de afwijking erbij, zodat het model gericht kan herstellen
function herstelVraag(som, opgave, regels, bedragen) {
  const lijst = regels.map((r, i) => {
    const ruw = bedragen && bedragen[i] != null ? bedragen[i] : "?";
    return r.naam + ": jij " + r.aantal + " x " + r.prijs + " = " + (Math.round(r.aantal * r.prijs * 100) / 100) + ", op de bon " + ruw;
  }).join("; ");
  return VRAAG +
    "\n\nLET OP - je vorige antwoord klopte niet. Je regels telden op tot " + som.toFixed(2) +
    " maar op de bon staat " + opgave.toFixed(2) + ". Dit had je: " + lijst + ". " +
    "Kijk opnieuw naar de bon en let op deze twee dingen: " +
    "(1) staat er een aantal zoals '2 x 0,82' terwijl jij aantal 1 nam, dan mist er een verdubbeling; " +
    "(2) staat er een getal in de productnaam zoals 'Tissuedoos 3 laags', dan is dat GEEN aantal maar een omschrijving. " +
    "Controleer elke regel met aantal x prijs = het bedrag rechts, en geef daarna het volledige, verbeterde antwoord.";
}

export async function lees(d) {
  const base64 = d.base64;
  const mime = d.mime || "image/jpeg";
  if (!base64) return { fout: "Geen foto meegestuurd." };

  // twee snelle pogingen bij OpenAI, dan Google als achtervang
  const pogingen = [
    ["OpenAI", (v) => bijOpenAI(base64, mime, v)],
    ["OpenAI", (v) => bijOpenAI(base64, mime, v)],
    ["Google 3.8 Flash", (v) => bijGoogle(base64, mime, "gemini-3.8-flash", v)],
    ["Google 3.5 Flash Lite", (v) => bijGoogle(base64, mime, "gemini-3.5-flash-lite", v)],
  ];

  const fouten = [];
  for (let i = 0; i < pogingen.length; i++) {
    const [naam, doen] = pogingen[i];
    try {
      let uit = netjes(await doen(null));
      if (!uit.regels.length) throw new Error("geen regels gelezen");

      // klopt de som niet met het totaal op de bon? dan gericht opnieuw vragen
      if (uit.totaal_bon && !uit.klopt) {
        try {
          const tweede = netjes(await doen(herstelVraag(uit.som_regels, uit.totaal_bon, uit.regels, uit.regelbedragen)));
          if (tweede.regels.length && (tweede.klopt || Math.abs(tweede.som_regels - uit.totaal_bon) < Math.abs(uit.som_regels - uit.totaal_bon))) {
            uit = tweede;
          }
        } catch (e) { fouten.push("herkansing: " + e.message); }
      }

      // een tweede, onafhankelijke lezing om fouten op te sporen
      if (uit.totaal_bon && !uit.klopt) {
        try {
          const derde = netjes(await doen(null));
          if (derde.regels.length && Math.abs(derde.som_regels - uit.totaal_bon) < Math.abs(uit.som_regels - uit.totaal_bon)) {
            uit = derde;
          }
        } catch (e) { fouten.push("tweede lezing: " + e.message); }
      }
      return uit;
    } catch (e) {
      fouten.push(naam + ": " + e.message);
    }
    await wacht(400 + i * 300);
  }

  return {
    fout: "De AI kon de bon niet lezen. Probeer het nog eens, of vul de regels hieronder met de hand in.",
    detail: fouten.join(" | ").slice(0, 400),
  };
}
