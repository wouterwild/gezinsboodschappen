// De bonfoto lezen: eerst OpenAI (betaald, direct beschikbaar), dan Google als achtervang.

const VRAAG =
  "Je krijgt een foto van een Nederlandse kassabon. Geef ALLEEN JSON terug, niets eromheen, in deze vorm: " +
  '{"winkel":"naam of null","datum":"YYYY-MM-DD of null","totaal_bon":0.00,"regels":[{"naam":"productnaam","aantal":1,"prijs":0.00,"regelbedrag":0.00,"twijfel":false}]} ' +
  "twijfel is true als je over die regel zelf niet zeker bent (onduidelijk gedrukt, onduidelijk aantal). Anders false.\n" +
  "\n\nDE KOLOMMEN: links de omschrijving (OMSCHRIJVING), dan een aantal, en HELEMAAL RECHTS het bedrag in EUR. " +
  "HET BEDRAG DAT HET VERST NAAR RECHTS STAAT IS HET BEDRAG DAT TELT. Dat is het bedrag van die hele regel.\n" +
  "regelbedrag is het bedrag dat op de bon in de rechterkolom achter die regel staat, precies zoals gedrukt.\n" +
  "\nAANTAL EN PRIJS - dit is de belangrijkste regel:\n" +
  "- LET OP: een getal in de PRODUCTNAAM is geen aantal. 'Tissuedoos 3 laags' is één product met 3 laags in de naam, " +
  "dus aantal 1 en het bedrag rechts (bijvoorbeeld 8,37) als prijs. Neem nooit een getal uit de naam als aantal.\n" +
  "- LET OP: staat er wel een aantal vóór de regel ('2 x 0,82'), dan is het aantal 2 en de prijs 0,82, en staat er rechts 1,64. " +
  "Vul aantal 2 en prijs 0,82 in, en regelbedrag 1.64.\n" +
  "- Staat er '3 x 4,79', dan betekent dat: 3 stuks, 4,79 per stuk. Het bedrag helemaal rechts is dan 14,37. " +
  "Vul in: aantal 3, prijs 4.79. Dus prijs is de prijs PER STUK, niet het bedrag achteraan.\n" +
  "- Staat er '2 x 2,49' en rechts 4,98, dan is het aantal 2 en de prijs 2.49.\n" +
  "- Staat er geen aantal voor de regel, dan is het aantal 1 en de prijs het bedrag rechts.\n" +
  "- Reken altijd na: aantal x prijs moet gelijk zijn aan het bedrag dat rechts staat. Klopt dat niet, " +
  "neem dan het bedrag rechts als waarheid en pas de prijs aan: prijs = bedrag rechts / aantal.\n" +
  "- Zet NOOIT het bedrag van de regel én de stukprijs in hetzelfde veld, en laat geen tweede getal als prijs doorglippen.\n" +
  "\nKORTINGEN: staat er 'Lidl Plus korting', 'In prijs verlaagd', 'korting', 'voordeel', 'actie', 'airmiles' of een bedrag met een minteken, " +
  "dan is dat een eigen regel met een NEGATIEF bedrag. Zo gaan ze van het totaal af.\n" +
  "\nWAT GEEN PRODUCTEN ZIJN: OMSCHRIJVING (de kop), Aantal, Totaal, Te betalen, Bankpas, PIN, contant, wisselgeld, " +
  "Merchant, Terminal, Periode, Transactie, Kopie kaarthouder, btw-regels. Sla die over.\n" +
  "Achter een bedrag staat soms een B of A: dat is het btw-tarief, geen prijs.\n" +
  "\nTOTAAL: zet het bedrag achter Totaal of Te betalen in totaal_bon. Tel daarna je eigen regels op " +
  "(aantal x prijs, met de kortingen eraf) en vergelijk met dat totaal. Klopt het niet, zoek dan de fout: " +
  "een regel die je oversloeg, een aantal dat je verkeerd las, of een regel waar je het regelbedrag als stukprijs nam. " +
  "Herstel het en geef pas daarna je antwoord. Een klein verschil door afronding is goed.\n" +
  "\nDATUM: zoek de aankoopdatum als YYYY-MM-DD. Nederlands: 03-04-2026 is 3 april 2026 (dag-maand-jaar), niet 4 maart. " +
  "Bij twijfel: null.\n" +
  "Rond geen prijzen af en verzin niets dat niet op de bon staat.";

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
    regelbedragen: (bon.regels || []).map((r) => (r.regelbedrag === undefined ? null : Number(r.regelbedrag))),
    twijfels: (bon.regels || []).map((r) => r.twijfel === true),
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
