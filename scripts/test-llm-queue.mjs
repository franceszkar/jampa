const baseUrl = process.env.LLM_SERVICE_URL || 'http://127.0.0.1:8030';

async function ask(content) {
  const response = await fetch(`${baseUrl}/v1/chat`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content }], max_tokens: 40,
      metadata: { consumer: 'panel_test', displayName: content } }),
  });
  return { status: response.status, body: await response.json() };
}

const requests = [ask('ช่วยนับ 1 ถึง 20 ช้า ๆ'), ask('ตอบคำว่า ทดสอบคิว เท่านั้น')];
const timer = setInterval(async () => {
  const runtime = await fetch(`${baseUrl}/runtime`).then(response => response.json());
  console.log(JSON.stringify({ inference: runtime.inferenceState,
    current: runtime.currentRequest?.displayName, queue: runtime.queuedRequests.map(item => item.displayName) }));
}, 1000);

try { console.log(JSON.stringify(await Promise.all(requests))); }
finally { clearInterval(timer); }
