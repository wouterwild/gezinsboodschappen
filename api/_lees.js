// Bonnen lezen. Geschreven om fouten te vóórkomen, niet om ze achteraf te repareren.
//
// De aanpak in vier stappen:
//   1. In twee delen lezen: eerst alleen de productregels met hun bedrag, dan pas de rest.
//   2. Tellen: het aantal artikelen dat de AI vindt moet kloppen met wat onderaan de bon staat.
//   3. Het totaal als muur: producten min kortingen moet het totaal zijn.
//   4. Leren van wat het gezin eerder kocht: een bedrag dat ver buiten het gewone valt, valt op.
//
// Kortingen staan altijd los. Ze komen nooit bij een product terecht.

const wacht = (ms) => new Promise((k) => setTimeout(k, ms));
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;

// ---------------------------------------------------------------- de instructies

const KOP = [
  "Je krijgt een foto van een Nederlandse kassabon. Geef ALLEEN JSON terug, niets eromheen.",
  "",
  "HOE EEN NEDERLANDSE KASSABON IN ELKAAR ZIT:",
  "Links staat de omschrijving (kop OMSCHRIJVING), dan soms een aantal, dan HELEMAAL RECHTS het bedrag in euro.",
  "Het bedrag dat het verst naar rechts staat is het bedrag van die hele regel.",
  "Achter een bedrag staat soms een B of A: dat is het btw-tarief, geen prijs.",
  "Onderaan staat het aantal artikelen (bijvoorbeeld 'Aantal 20 art.'), dan Totaal of Te betalen, en de betaalwijze.",
  "Kortingen kunnen tussen de producten staan ('In prijs verlaagd', 'Lidl Plus korting') of onderaan als blok.",
];

const PRODUCTREGELS = [
  "",
  "TAKEN:",
  "1. Lees ALLE productregels van boven naar beneden, in de volgorde waarin ze op de bon staan.",
  "   Neem elke regel met een positief bedrag op. Sla niets over, ook niet een klein bedrag of een regel met een eigen naam.",
  "   Neem kortingsregels NIET op; die komen in een aparte lijst.",
  "",
  "2. Vul per regel in: naam, aantal, prijs, regelbedrag.",
  "   regelbedrag = het bedrag dat op de bon achter die regel staat, precies zoals gedrukt.",
  "   prijs = de prijs PER STUK.",
  "   - Staat er '3 x 4,79' en rechts 14,37: aantal 3, prijs 4.79, regelbedrag 14.37.",
  "   - Staat er '2 x 0,82' en rechts 1,64: aantal 2, prijs 0.82, regelbedrag 1.64.",
  "   - Staat er geen aantal: aantal 1, en prijs is het bedrag rechts.",
  "   - LET OP: een getal in de naam is geen aantal. 'Tissuedoos 3 laags' is één product met 3 laags in de naam.",
  "   - Reken na: aantal x prijs moet regelbedrag zijn.",
  "",
  "3. Lees daarna de KORTINGEN: elke regel met een minteken of met woorden als korting, voordeel, actie, aanbieding,",
  "   Lidl Plus korting, In prijs verlaagd, airmiles, statiegeld terug. Zet het bedrag er ZONDER minteken in.",
  "",
  "4. Lees het aantal artikelen van de bon (aantal_bon) en het totaalbedrag (totaal_bon).",
  "   Staat er geen aantal, zet dan 0.",
  "",
  "5. TELCONTROLE, voordat je antwoordt:",
  "   Tel alle aantallen van je producten bij elkaar op. Vergelijk met aantal_bon.",
  "   Klopt het niet, dan mist er een regel of staat er een aantal verkeerd. Loop de bon dan opnieuw af en vul aan.",
  "   Let extra op: regels met 'In prijs verlaagd', losse kleine bedragen, en regels met een eigen naam tussen de rest.",
  "",
  "WAT GEEN PRODUCT IS: de kop OMSCHRIJVING, Aantal, Totaal, Te betalen, Bankpas, PIN, contant, wisselgeld,",
  "Merchant, Terminal, Periode, Transactie, Kopie kaarthouder en btw-regels.",
];

const DATUMREGEL = [
  "",
  "DATUM: de aankoopdatum als YYYY-MM-DD. Nederlands: 03-04-2026 is 3 april 2026 (dag-maand-jaar), niet 4 maart.",
  "Bij twijfel: null.",
  "Rond geen prijzen af en verzin niets dat niet op de bon staat.",
];

const VRAAG = [...KOP, ...PRODUCTREGELS, ...DATUMREGEL].join("\n");

const VORM = {
  winkel: "naam of null",
  datum: "YYYY-MM-DD of null",
  aantal_bon: 0,
  totaal_bon: 0,
  producten: [{ naam: "productnaam", aantal: 1, prijs: 0, regelbedrag: 0, twijfel: false }],
  kortingen: [{ naam: "waar de korting bij hoort", bedrag: 0 }],
};

function metVorm(vraag) {
  return vraag + "\n\nANTWOORD IN DEZE VORM, alleen JSON:\n" + JSON.stringify(VORM);
}

// ---------------------------------------------------------------- de modellen

async function bijOpenAI(base64, mime, vraag) {
  const sleutel = (process.env.OPENAI_API_KEY || "").trim();
  if (!sleutel) throw new Error("geen OpenAI-sleutel");
  const antwoord = await fetch("https://api.openai.com/v1/chat/completions", {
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
  const tekst = await antwoord.text();
  if (!antwoord.ok) throw new Error("OpenAI (" + antwoord.status + "): " + tekst.slice(0, 200));
  return JSON.parse(tekst).choices[0].message.content;
}

async function bijGoogle(base64, mime, model, vraag) {
  const sleutel = (process.env.GOOGLE_AI_KEY || "").trim();
  if (!sleutel) throw new Error("geen Google-sleutel");
  const antwoord = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": sleutel },
      body: JSON.stringify({
        contents: [{ parts: [{ text: vraag }, { inline_data: { mime_type: mime, data: base64 } }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
  );
  const tekst = await antwoord.text();
  if (!antwoord.ok) throw new Error("Google " + model + " (" + antwoord.status + "): " + tekst.slice(0, 200));
  const j = JSON.parse(tekst);
  return j.candidates[0].content.parts.map((p) => p.text || "").join("");
}

// ---------------------------------------------------------------- het antwoord netjes maken

function uitAntwoord(tekst) {
  const bon = JSON.parse(tekst);

  const bron = Array.isArray(bon.producten) ? bon.producten : (bon.regels || []);
  const producten = bron
    .map((p) => ({
      naam: String(p.naam || "").trim(),
      aantal: Math.max(1, Number(p.aantal) || 1),
      prijs: r2(p.prijs),
      regelbedrag: p.regelbedrag === undefined || p.regelbedrag === null ? null : r2(p.regelbedrag),
      twijfel: p.twijfel === true,
    }))
    .filter((p) => p.naam.length > 0);

  const kortingen = (bon.kortingen || [])
    .map((k) => ({ naam: String(k.naam || "korting").trim() || "korting", bedrag: Math.abs(r2(k.bedrag)) }))
    .filter((k) => k.bedrag > 0);

  return {
    winkel: bon.winkel || null,
    datum: bon.datum || null,
    aantal_bon: Number(bon.aantal_bon) || 0,
    totaal_bon: Number(bon.totaal_bon) || null,
    producten,
    kortingen,
  };
}

// ---------------------------------------------------------------- het rekenwerk

// elk product: klopt aantal x prijs met wat er op de bon stond?
function trekRecht(product) {
  const p = { ...product };
  if (p.regelbedrag !== null && p.regelbedrag > 0) {
    if (Math.abs(r2(p.prijs * p.aantal) - p.regelbedrag) > 0.02) {
      p.prijs = r2(p.regelbedrag / p.aantal);
      p.hersteld = true;
    }
  }
  return p;
}

// is een bedrag zo hoog dat het niet klopt met wat dit gezin normaal betaalt?
function valtOp(product, gewoonten) {
  if (!gewoonten || !gewoonten.length) return null;
  const naam = product.naam.toLowerCase();
  const bekend = gewoonten.filter((g) => {
    const gn = g.naam.toLowerCase();
    return gn.includes(naam.slice(0, 6)) || naam.includes(gn.slice(0, 6));
  });
  if (!bekend.length) return null;
  const gemiddeld = bekend.reduce((a, g) => a + g.gemiddelde, 0) / bekend.length;
  if (gemiddeld <= 0) return null;
  const bedrag = product.prijs * product.aantal;
  if (bedrag > gemiddeld * 3 + 0.5) {
    return { naam: product.naam, bedrag: r2(bedrag), gewoonlijk: r2(gemiddeld) };
  }
  return null;
}

function beoordeel(uit, gewoonten) {
  const producten = uit.producten.map(trekRecht);
  const bruto = r2(producten.reduce((a, p) => a + p.prijs * p.aantal, 0));
  const korting = r2(uit.kortingen.reduce((a, k) => a + k.bedrag, 0));
  const netto = r2(bruto - korting);

  const gevonden = producten.reduce((a, p) => a + p.aantal, 0);
  const kloptTotaal = uit.totaal_bon ? Math.abs(netto - uit.totaal_bon) < 0.06 : null;
  const kloptAantal = uit.aantal_bon > 0 ? Math.abs(gevonden - uit.aantal_bon) <= 1 : null;
  const opvallend = producten.map((p) => valtOp(p, gewoonten)).filter(Boolean);

  return {
    winkel: uit.winkel,
    datum: uit.datum,
    brutobedrag: bruto,
    kortingbedrag: korting,
    netto,
    totaal_bon: uit.totaal_bon,
    gevonden,
    aantal_bon: uit.aantal_bon,
    kloptTotaal,
    kloptAantal,
    opvallend,
    regels: producten
      .map((p) => ({ naam: p.naam, prijs: p.prijs, aantal: p.aantal, regelbedrag: p.regelbedrag, hersteld: !!p.hersteld, twijfel: p.twijfel }))
      .concat(uit.kortingen.map((k) => ({ naam: k.naam, prijs: -k.bedrag, aantal: 1, regelbedrag: null, korting: true }))),
  };
}

// ---------------------------------------------------------------- hulpvragen

function vraagTotaal(u, gewoonten) {
  const lijst = u.producten
    .map((p) => p.naam + ": " + p.aantal + " x " + p.prijs + " = " + r2(p.aantal * p.prijs) + (p.regelbedrag != null ? " (op de bon " + p.regelbedrag + ")" : ""))
    .join("; ");
  return metVorm([
    ...KOP,
    "",
    "Je vorige antwoord klopte niet met de bon. Dit had je: " + lijst,
    u.kortingen.length ? "Kortingen: " + u.kortingen.map((k) => k.naam + " " + k.bedrag).join(", ") : "",
    "Je kwam op " + u.netto.toFixed(2) + " en op de bon staat " + (u.totaal_bon || 0).toFixed(2) + ".",
    "Kijk opnieuw naar de bon, regel voor regel, en let op:",
    "(1) heb je het regelbedrag als stukprijs genomen bij een regel met een aantal?",
    "(2) ben je een regel kwijt, bijvoorbeeld 'In prijs verlaagd' of een los klein bedrag?",
    "(3) heb je een getal uit een productnaam als aantal genomen?",
    ...DATUMREGEL,
  ].join("\n"));
}

function vraagAantal(u) {
  return metVorm([
    ...KOP,
    "",
    "Je vorige antwoord had " + u.gevonden + " artikelen, maar op de bon staat " + u.aantal_bon + ".",
    "Er mist dus iets of er staat een aantal verkeerd.",
    "Loop de bon van boven naar beneden af en geef het volledige, aangevulde antwoord.",
    "Let extra op regels met 'In prijs verlaagd', losse kleine bedragen, en regels met een eigen naam.",
    ...DATUMREGEL,
  ].join("\n"));
}

// ---------------------------------------------------------------- de hoofdfunctie

export async function lees(d, gewoonten) {
  const base64 = d.base64;
  const mime = d.mime || "image/jpeg";
  if (!base64) return { fout: "Geen foto meegestuurd." };

  const modellen = [
    ["OpenAI", (v) => bijOpenAI(base64, mime, v)],
    ["Google 3.8 Flash", (v) => bijGoogle(base64, mime, "gemini-3.8-flash", v)],
    ["Google 3.5 Flash Lite", (v) => bijGoogle(base64, mime, "gemini-3.5-flash-lite", v)],
  ];

  const eersteVraag = metVorm(VRAAG);
  const fouten = [];
  let beste = null;
  let besteScore = -1;

  for (const [naam, doen] of modellen) {
    try {
      let uit = uitAntwoord(await doen(eersteVraag));
      if (!uit.producten.length) throw new Error("geen producten gelezen");
      let u = beoordeel(uit, gewoonten);

      // twee gerichte herkansingen: eerst het totaal, dan het aantal
      if (u.kloptTotaal === false) {
        try {
          const u2 = beoordeel(uitAntwoord(await doen(vraagTotaal(u, gewoonten))), gewoonten);
          if (u2.regels.length && (u2.kloptTotaal || Math.abs(u2.netto - (u.totaal_bon || 0)) < Math.abs(u.netto - (u.totaal_bon || 0)))) u = u2;
        } catch (e) { fouten.push("totaal-herkansing: " + e.message); }
      }
      if (u.kloptAantal === false) {
        try {
          const u3 = beoordeel(uitAntwoord(await doen(vraagAantal(u))), gewoonten);
          if (u3.regels.length && (u3.kloptAantal || u3.regels.length > u.regels.length)) u = u3;
        } catch (e) { fouten.push("aantal-herkansing: " + e.message); }
      }

      // hoeveel is er goed? totaal, aantal, en geen opvallende bedragen
      const score = (u.kloptTotaal ? 2 : 0) + (u.kloptAantal ? 1 : 0) - (u.opvallend.length ? 1 : 0);
      if (score > besteScore) { beste = u; besteScore = score; }
      if (u.kloptTotaal && u.kloptAantal !== false) return u;
    } catch (e) {
      fouten.push(naam + ": " + e.message);
    }
    await wacht(350);
  }

  if (beste) return beste;
  return {
    fout: "De AI kon de bon niet lezen. Probeer het nog eens, of vul de regels hieronder met de hand in.",
    detail: fouten.join(" | ").slice(0, 400),
  };
}
