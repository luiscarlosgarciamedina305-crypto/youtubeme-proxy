/**
 * YouTubeME Proxy Server
 * Intermediario ligero para J2ME - Sony Ericsson Aino U10a
 * Deployable en Render.com (plan gratuito)
 * Licencia: MIT (uso libre)
 */

const http = require("http");
const https = require("https");
const url = require("url");

const PORT = process.env.PORT || 3000;
const YT_API_KEY = process.env.YT_API_KEY || "TU_API_KEY_AQUI";
const YT_API_BASE = "www.googleapis.com";

// Responde con texto plano separado por pipes "|" para fácil parseo en J2ME
function sendResponse(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=UTF-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=60",
  });
  res.end(text);
}

// Llama a la YouTube Data API v3 (HTTPS)
function youtubeRequest(path, callback) {
  const options = {
    hostname: YT_API_BASE,
    path: path,
    method: "GET",
    headers: { "User-Agent": "YouTubeME-Proxy/1.0" },
  };

  const req = https.request(options, (response) => {
    let data = "";
    response.on("data", (chunk) => (data += chunk));
    response.on("end", () => {
      try {
        callback(null, JSON.parse(data));
      } catch (e) {
        callback("JSON parse error: " + e.message);
      }
    });
  });

  req.on("error", (e) => callback("Request error: " + e.message));
  req.setTimeout(8000, () => {
    req.destroy();
    callback("Timeout");
  });
  req.end();
}

// Formatea items de YouTube a texto plano para J2ME
// Formato: ID|TITULO|CANAL|DURACION|THUMBNAIL_URL\n
function formatItems(items) {
  return items
    .map((item) => {
      const id =
        typeof item.id === "object" ? item.id.videoId || "" : item.id || "";
      const snippet = item.snippet || {};
      const title = (snippet.title || "Sin titulo")
        .replace(/\|/g, "-")
        .replace(/\n/g, " ")
        .substring(0, 60);
      const channel = (snippet.channelTitle || "Desconocido")
        .replace(/\|/g, "-")
        .substring(0, 30);
      const thumb =
        (snippet.thumbnails &&
          snippet.thumbnails.default &&
          snippet.thumbnails.default.url) ||
        "";
      const duration =
        (item.contentDetails && item.contentDetails.duration) || "PT0S";
      return `${id}|${title}|${channel}|${formatDuration(duration)}|${thumb}`;
    })
    .join("\n");
}

// Convierte duración ISO 8601 a MM:SS
function formatDuration(iso) {
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return "0:00";
  const h = parseInt(match[1] || 0);
  const m = parseInt(match[2] || 0);
  const s = parseInt(match[3] || 0);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// Obtiene duración de videos por ID
function enrichWithDuration(items, callback) {
  const ids = items
    .map((i) => (typeof i.id === "object" ? i.id.videoId : i.id))
    .filter(Boolean)
    .join(",");

  if (!ids) return callback(items);

  const path = `/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(ids)}&key=${YT_API_KEY}`;

  youtubeRequest(path, (err, data) => {
    if (err || !data.items) return callback(items);
    const durMap = {};
    data.items.forEach((v) => (durMap[v.id] = v));
    items.forEach((item) => {
      const vid = typeof item.id === "object" ? item.id.videoId : item.id;
      if (durMap[vid]) item.contentDetails = durMap[vid].contentDetails;
    });
    callback(items);
  });
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;
  const query = parsed.query;

  // --- RUTA: /search?q=TERMINO&max=10 ---
  if (pathname === "/search") {
    const q = query.q || "";
    const max = Math.min(parseInt(query.max || 10), 20);

    if (!q) return sendResponse(res, 400, "ERROR|Falta parametro q");

    const path =
      `/youtube/v3/search?part=snippet&type=video&q=${encodeURIComponent(q)}` +
      `&maxResults=${max}&key=${YT_API_KEY}&safeSearch=moderate` +
      `&videoEmbeddable=true&fields=items(id,snippet(title,channelTitle,thumbnails))`;

    youtubeRequest(path, (err, data) => {
      if (err) return sendResponse(res, 500, "ERROR|" + err);
      if (!data.items || data.items.length === 0)
        return sendResponse(res, 200, "EMPTY|Sin resultados");

      enrichWithDuration(data.items, (items) => {
        sendResponse(res, 200, "OK\n" + formatItems(items));
      });
    });
    return;
  }

  // --- RUTA: /trending?max=10 ---
  if (pathname === "/trending") {
    const max = Math.min(parseInt(query.max || 10), 20);

    const path =
      `/youtube/v3/videos?part=snippet,contentDetails&chart=mostPopular` +
      `&regionCode=MX&maxResults=${max}&key=${YT_API_KEY}` +
      `&fields=items(id,snippet(title,channelTitle,thumbnails),contentDetails(duration))`;

    youtubeRequest(path, (err, data) => {
      if (err) return sendResponse(res, 500, "ERROR|" + err);
      if (!data.items || data.items.length === 0)
        return sendResponse(res, 200, "EMPTY|Sin resultados");

      sendResponse(res, 200, "OK\n" + formatItems(data.items));
    });
    return;
  }

  // --- RUTA: /watch?id=VIDEO_ID ---
  // Devuelve URL de reproducción via yt-dlp si está disponible, si no, link directo
  if (pathname === "/watch") {
    const id = query.id || "";
    if (!id) return sendResponse(res, 400, "ERROR|Falta parametro id");

    // Para J2ME devolvemos el link m.youtube.com que abre el navegador del teléfono
    const watchUrl = `https://m.youtube.com/watch?v=${id}`;
    sendResponse(res, 200, "URL|" + watchUrl);
    return;
  }

  // --- RUTA: /ping ---
  if (pathname === "/ping") {
    sendResponse(res, 200, "PONG|YouTubeME Proxy v1.0");
    return;
  }

  sendResponse(res, 404, "ERROR|Ruta no encontrada");
});

server.listen(PORT, () => {
  console.log(`[YouTubeME Proxy] Escuchando en puerto ${PORT}`);
});
