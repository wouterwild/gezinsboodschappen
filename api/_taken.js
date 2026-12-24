import { randomUUID, timingSafeEqual } from "node:crypto";

// Alleen met de juiste gezinscode krijg je toegang.
export async function mag(req, res) {
  const goed = process.env.GEZINSCODE;
  if (!goed) { res.status(500).json({ fout: "GEZINSCODE ontbreekt in Vercel." }); return false; }
  let code = "";
  try { code = decodeURIComponent(req.headers["x-gezinscode"] || ""); } catch { /* ongeldig */ }
  const a = Buffer.from(code), b = Buffer.from(goed.trim());
  if (a.length === b.length && timingSafeEqual(a, b)) return true;
  await new Promise((k) => setTimeout(k, 1000));
  res.status(401).json({ fout: "De gezinscode klopt niet." });
  return false;
}

const basis = () => process.env.SUPABASE_URL.trim().replace(/\/+$/, "");
function koppen(extra) {
  const k = process.env.SUPABASE_SERVICE_KEY.trim();
  const h = { apikey: k, ...extra };
  if (k.startsWith("eyJ")) h.Authorization = "Bearer " + k;
  return h;
}
async function sb(pad, method = "GET", body) {
  const r = await fetch(basis() + pad, {
    method, headers: koppen({ "Content-Type": "application/json" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text();
  if (!r.ok) throw new Error("Supabase-fout " + r.status + ": " + t.slice(0, 300));
  return t ? JSON.parse(t) : null;
}

export async function gegevens() {
  const [bonnen, lijst] = await Promise.all([
    sb("/rest/v1/bonnen?select=*,bonregels(*)&order=datum.desc"),
    sb("/rest/v1/lijstitems?select=*&order=gemaakt_op.asc"),
  ]);
  const paden = bonnen.map((b) => b.foto_pad).filter(Boolean);
  if (paden.length) {
    try {
      const links = await sb("/storage/v1/object/sign/bonfotos", "POST", { expiresIn: 3600, paths: paden });
      for (const b of bonnen) {
        const l = links.find((x) => x.path === b.foto_pad);
        if (l && l.signedURL) b.foto_url = basis() + "/storage/v1" + l.signedURL;
      }
    } catch (e) { console.error(e); }
  }
  return { bonnen, lijst };
}

export async function bonOpslaan(d) {
  const id = randomUUID();
  let foto_pad = null, foto_fout = false;
  if (d.foto) {
    const f = await fetch(basis() + "/storage/v1/object/bonfotos/" + id + ".jpg", {
      method: "POST", headers: koppen({ "Content-Type": "image/jpeg" }), body: Buffer.from(d.foto, "base64"),
    });
    if (f.ok) foto_pad = id + ".jpg";
    else { foto_fout = true; console.error(await f.text()); }
  }
  await sb("/rest/v1/bonnen", "POST", {
    id, datum: d.datum, winkel: d.winkel, wie: d.wie, goedgekeurd_door: d.goedgekeurd_door,
    goedgekeurd_op: new Date().toISOString().slice(0, 16).replace("T", " "), foto_pad,
  });
  try {
    await sb("/rest/v1/bonregels", "POST", d.regels.map((r) => ({ bon_id: id, naam: r.naam, aantal: r.aantal, prijs: r.prijs })));
  } catch (e) {
    await sb("/rest/v1/bonnen?id=eq." + id, "DELETE");
    throw e;
  }
  return { gelukt: true, foto_fout };
}

// Een bon achteraf aanpassen: winkel, datum, wie en alle producten.
export async function bonAanpassen(d) {
  if (!d || !d.id) return { fout: "Geen bon opgegeven." };
  const bon = await sb("/rest/v1/bonnen?id=eq." + encodeURIComponent(d.id) + "&select=id");
  if (!bon || !bon.length) return { fout: "Die bon bestaat niet meer." };
  if (!Array.isArray(d.regels) || !d.regels.length) return { fout: "Een bon heeft minstens één product nodig." };

  await sb("/rest/v1/bonnen?id=eq." + encodeURIComponent(d.id), "PATCH", {
    winkel: d.winkel, datum: d.datum, wie: d.wie,
  });

  // de producten vervangen: eerst weg, dan opnieuw
  await sb("/rest/v1/bonregels?bon_id=eq." + encodeURIComponent(d.id), "DELETE");
  await sb("/rest/v1/bonregels", "POST", d.regels.map((r) => ({
    bon_id: d.id, naam: r.naam, aantal: r.aantal || 1, prijs: r.prijs || 0,
  })));
  return { gelukt: true };
}

// Een bon weghalen, met alles wat eraan hangt.
export async function bonWeg(d) {
  if (!d || !d.id) return { fout: "Geen bon opgegeven." };
  const bon = await sb("/rest/v1/bonnen?id=eq." + encodeURIComponent(d.id) + "&select=*");
  if (!bon || !bon.length) return { fout: "Die bon bestaat niet meer." };

  // eerst de producten, dan de bon zelf
  await sb("/rest/v1/bonregels?bon_id=eq." + encodeURIComponent(d.id), "DELETE");
  await sb("/rest/v1/bonnen?id=eq." + encodeURIComponent(d.id), "DELETE");

  // de foto uit de opslag halen, als die er is
  if (bon[0].foto_pad) {
    try {
      await fetch(basis() + "/storage/v1/object/bonfotos/" + bon[0].foto_pad, {
        method: "DELETE", headers: koppen({}),
      });
    } catch (e) { console.error(e); }
  }
  return { gelukt: true };
}

export async function lijstActie(methode, d) {
  // de lijst gaat als { wat, body } binnen vanuit de pagina
  if (d && d.wat === "lijst") d = d.body || d;
  const pad = "/rest/v1/lijstitems";
  const id = Number(d.id);
  if (methode === "POST") {
    const items = Array.isArray(d.items) ? d.items : [d];
    await sb(pad, "POST", items.map((i) => ({ tekst: i.tekst, wie: i.wie || "", soort: i.soort || "item" })));
  } else if (methode === "PATCH" && id) {
    await sb(pad + "?id=eq." + id, "PATCH", { klaar: !!d.klaar });
  } else if (methode === "DELETE" && (d.alles || d.afgevinkt)) {
    await sb(pad + (d.alles ? "?id=gt.0" : "?soort=eq.item&klaar=eq.true"), "DELETE");
  } else return { fout: "Onbekende aanvraag." };
  return { gelukt: true };
}
