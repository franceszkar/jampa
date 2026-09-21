const backend = process.env.LLM_SERVICE_URL || "http://127.0.0.1:8030";

async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  try {
    const response = await fetch(`${backend}/${path.join("/")}`, {
      method: request.method,
      headers: {
        "content-type":
          request.headers.get("content-type") || "application/json",
      },
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
      signal: AbortSignal.timeout(request.method === "GET" ? 3000 : 310_000),
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        "content-type":
          response.headers.get("content-type") || "application/json",
      },
    });
  } catch {
    return Response.json(
      { detail: "LLM Service unavailable" },
      { status: 503 },
    );
  }
}
export const GET = proxy;
export const POST = proxy;
