// Server-side proxy so the management token never reaches the browser.
// Client components call /api/gateway/<path> and this forwards to the gateway.
const BASE = () => process.env.GATEWAY_API_URL || "http://127.0.0.1:18081";
const TOKEN = () => process.env.GATEWAY_API_TOKEN || "";

async function forward(req, pathSegments) {
  const path = "/" + pathSegments.join("/");
  const url = new URL(req.url);
  const target = `${BASE()}${path}${url.search}`;

  const headers = { authorization: `Bearer ${TOKEN()}` };
  const contentType = req.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;

  const init = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.text();
  }

  try {
    const res = await fetch(target, { ...init, cache: "no-store" });
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: {
        "content-type": res.headers.get("content-type") || "application/json",
      },
    });
  } catch (err) {
    return Response.json(
      { error: { code: "GATEWAY_UNREACHABLE", message: String(err.message || err) } },
      { status: 502 }
    );
  }
}

export async function GET(req, { params }) {
  const { path } = await params;
  return forward(req, path);
}
export async function POST(req, { params }) {
  const { path } = await params;
  return forward(req, path);
}
export async function PATCH(req, { params }) {
  const { path } = await params;
  return forward(req, path);
}
export async function DELETE(req, { params }) {
  const { path } = await params;
  return forward(req, path);
}
