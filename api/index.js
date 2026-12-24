// Alles in een: levert de pagina en handelt de gegevens af.
import { mag, gegevens, bonOpslaan, lijstActie } from "./_taken.js";
import { lees } from "./_lees.js";

export const config = { api: { bodyParser: { sizeLimit: "6mb" } } };

export function leesLichaam(req) {
  if (req.body && typeof req.body === "object") return req.body;
  return new Promise((klaar) => {
    let t = "";
    req.on("data", (stuk) => { t += stuk; });
    req.on("end", () => { try { klaar(JSON.parse(t || "{}")); } catch { klaar({}); } });
  });
}

export default async function handler(req, res) {
  try {
    const pagina = await fetch(new URL("/index.html", "file://" + process.cwd())).then((r) => r.text()).catch(() => null);
    if (req.method === "GET" && !req.query.wat) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(pagina || "<h1>index.html niet gevonden</h1>");
    }
    if (!(await mag(req, res))) return;
    const wat = req.query.wat;
    const d = await leesLichaam(req);
    if (req.method === "GET" && wat === "check") return res.status(200).json({ gelukt: true });
    if (req.method === "GET" && wat === "alles") return res.status(200).json(await gegevens());
    if (req.method === "POST" && wat === "bon") return res.status(200).json(await bonOpslaan(d));
    if (wat === "lijst") return res.status(200).json(await lijstActie(req.method, d));
    if (req.method === "POST" && wat === "lees-bon") return res.status(200).json(await lees(d, res));
    return res.status(400).json({ fout: "Onbekende aanvraag." });
  } catch (fout) {
    console.error(fout);
    return res.status(500).json({ fout: String(fout.message || fout) });
  }
}
