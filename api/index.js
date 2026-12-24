// Alles in een: levert de pagina en handelt de gegevens af.
import fs from "node:fs";
import path from "node:path";
import { mag, gegevens, bonOpslaan, bonWeg, bonAanpassen, lijstActie } from "./_taken.js";
import { lees } from "./_lees.js";

// Ruim de tijd voor de AI: een foto lezen mag even duren.
export const maxDuration = 60;
export const config = { api: { bodyParser: { sizeLimit: "8mb" } } };

export function leesLichaam(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return new Promise((klaar) => {
    let t = "";
    req.on("data", (stuk) => { t += stuk; });
    req.on("end", () => { try { klaar(JSON.parse(t || "{}")); } catch { klaar({}); } });
  });
}

function leesPagina() {
  const kandidaten = [
    path.join(process.cwd(), "index.html"),
    path.join(process.cwd(), "..", "index.html"),
  ];
  for (const p of kandidaten) {
    try { return fs.readFileSync(p, "utf8"); } catch { /* volgende */ }
  }
  return null;
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET" && !req.query.wat) {
      const pagina = leesPagina();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(pagina || "<h1>De pagina kon niet worden gevonden.</h1>");
    }

    if (!(await mag(req, res))) return;

    const wat = req.query.wat;

    if (req.method === "GET" && wat === "check") return res.status(200).json({ gelukt: true });

    // de bonfoto lezen duurt het langst, dus die krijgt alle ruimte
    if (req.method === "POST" && wat === "lees-bon") {
      const d = await leesLichaam(req);
      return res.status(200).json(await lees(d));
    }

    const d = await leesLichaam(req);

    if (req.method === "GET" && wat === "alles") return res.status(200).json(await gegevens());
    if (req.method === "POST" && wat === "bon") return res.status(200).json(await bonOpslaan(d));
    if (req.method === "DELETE" && wat === "bon-weg") return res.status(200).json(await bonWeg(d));
    if (req.method === "PATCH" && wat === "bon-aanpassen") return res.status(200).json(await bonAanpassen(d));
    if (wat === "lijst") return res.status(200).json(await lijstActie(req.method, { wat, body: d }));

    return res.status(400).json({ fout: "Onbekende aanvraag." });
  } catch (fout) {
    console.error(fout);
    return res.status(500).json({ fout: String(fout.message || fout) });
  }
}
