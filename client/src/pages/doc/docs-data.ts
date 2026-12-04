export type CodeLang = "curl" | "node" | "python" | "php";

export interface ParamDef {
  name: string;
  type: string;
  required?: boolean;
  description: string;
}

export interface EndpointDoc {
  id: string;
  group: string;
  title: string;
  method?: "GET" | "POST" | "PATCH" | "WEBHOOK" | "GUIDE";
  path?: string;
  summary: string;
  description: string;
  callout?: {
    type: "tip" | "warning" | "info";
    title: string;
    body: string;
  };
  params?: ParamDef[];
  queryParams?: ParamDef[];
  code: Record<CodeLang, string>;
  responseJson?: string;
  tryItPath?: string;
}

export const API_BASE_URL = "https://api.callingai.in/v1";

export const DOC_GROUPS = [
  { id: "getting-started", label: "Getting Started" },
  { id: "account", label: "Account & Credits" },
  { id: "ai-calling", label: "AI Voice Calling" },
  { id: "recordings", label: "Recordings & Insights" },
  { id: "dialer", label: "Human Softphone Dialer" },
  { id: "whatsapp", label: "WhatsApp Messaging" },
  { id: "webhooks", label: "Webhooks & Security" },
];

export const DOC_SECTIONS: EndpointDoc[] = [
  {
    id: "quickstart",
    group: "getting-started",
    title: "Introduction & Quick Start",
    method: "GUIDE",
    summary: "Integrate live AI Voice Calling, Auto-Call workflows, Call Recordings, Credit Balance, Human Softphone Dialer, and WhatsApp Messaging into any website, CRM, or mobile app in minutes.",
    description:
      "The CallingAI REST API uses predictable resource-oriented URLs, accepts JSON request bodies, returns JSON responses (or MP3 audio streams for recordings), and uses standard HTTP status codes. Every API request is authenticated using a Bearer API Key (`cai_live_...`) generated from your CallingAI Dashboard → API & Webhooks.",
    callout: {
      type: "info",
      title: "Base URL",
      body: "All production API requests go to https://api.callingai.in/v1 (also accessible via https://callingai.in/api/v1). Always use HTTPS.",
    },
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1" \\
  -H "Accept: application/json"`,
      node: `const res = await fetch("https://api.callingai.in/v1");
const data = await res.json();
console.log(data);`,
      python: `import requests

res = requests.get("https://api.callingai.in/v1")
print(res.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1");
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$response = curl_exec($ch);
curl_close($ch);
echo $response;`,
    },
    responseJson: `{
  "service": "CallingAI Developer API",
  "version": "1.0.0",
  "status": "operational",
  "docs": "https://api.callingai.in/doc"
}`,
    tryItPath: "/v1",
  },
  {
    id: "authentication",
    group: "getting-started",
    title: "Authentication",
    method: "GUIDE",
    summary: "Authenticate every API call using your secret Bearer token in the Authorization header.",
    description:
      "Generate an API key from https://callingai.in/app/developers → API Keys. Pass it in the `Authorization` header as `Bearer cai_live_...` (or in the `X-API-Key` header). Never expose your secret API key inside client-side browser JavaScript or mobile app source code — always call CallingAI from your own backend server.",
    callout: {
      type: "warning",
      title: "Keep Your API Key Private",
      body: "Your API key carries full permission to place billable calls and access call recordings. Store it in environment variables (e.g. CALLINGAI_API_KEY) on your backend.",
    },
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/balance" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `const API_KEY = process.env.CALLINGAI_API_KEY;

const res = await fetch("https://api.callingai.in/v1/balance", {
  headers: {
    "Authorization": \`Bearer \${API_KEY}\`,
    "Content-Type": "application/json"
  }
});`,
      python: `import os, requests

API_KEY = os.environ["CALLINGAI_API_KEY"]
headers = {"Authorization": f"Bearer {API_KEY}"}
res = requests.get("https://api.callingai.in/v1/balance", headers=headers)`,
      php: `<?php
$apiKey = getenv("CALLINGAI_API_KEY");
$ch = curl_init("https://api.callingai.in/v1/balance");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer " . $apiKey,
    "Accept: application/json"
  ]
]);
$response = curl_exec($ch);`,
    },
  },
  {
    id: "balance",
    group: "account",
    title: "Check Credit Balance",
    method: "GET",
    path: "/v1/balance",
    summary: "Display your live remaining credit balance inside your own website, SaaS panel, or CRM.",
    description:
      "Returns the authenticated account's real-time credit balance, account email, and plan status. Use this endpoint to show a live balance widget in your admin panel or trigger low-credit alerts before running bulk auto-call campaigns.",
    callout: {
      type: "tip",
      title: "Billing Rates Per Minute",
      body: "Low-Cost AI: 1 credit/min • Standard AI: 1.5 credits/min • High Audio HD AI: 2 credits/min • Human Dialer: 1 credit/min. Calls are billed per started minute.",
    },
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/balance" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `const res = await fetch("https://api.callingai.in/v1/balance", {
  headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` }
});
const { credits, email } = await res.json();
console.log(\`Remaining credits for \${email}: \${credits}\`);`,
      python: `import requests

res = requests.get(
    "https://api.callingai.in/v1/balance",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)
data = res.json()
print("Credits:", data["credits"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/balance");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
$data = json_decode(curl_exec($ch), true);
echo "Balance: " . $data["credits"] . " credits";`,
    },
    responseJson: `{
  "userId": "usr_8f42c1a0...",
  "email": "founder@yourcompany.com",
  "name": "Your Company",
  "credits": 245.5,
  "plan": "pro"
}`,
    tryItPath: "/v1/balance",
  },
  {
    id: "list-agents",
    group: "account",
    title: "List AI Voice Agents",
    method: "GET",
    path: "/v1/agents",
    summary: "Fetch all AI agents configured in your account along with their Agent IDs, voices, and audio tiers.",
    description:
      "Use this endpoint to populate an agent selector dropdown in your app or find the `agentId` required when triggering outbound AI calls.",
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/agents" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `const res = await fetch("https://api.callingai.in/v1/agents", {
  headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` }
});
const { agents } = await res.json();
console.log(agents);`,
      python: `import requests

res = requests.get(
    "https://api.callingai.in/v1/agents",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)
for agent in res.json()["agents"]:
    print(agent["id"], agent["name"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/agents");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
$data = json_decode(curl_exec($ch), true);
print_r($data["agents"]);`,
    },
    responseJson: `{
  "agents": [
    {
      "id": "agt_91a2b3c4",
      "name": "Sales & Demo Qualification AI",
      "voice": "Kore",
      "language": "hi-IN",
      "audioTier": "standard",
      "createdAt": "2026-12-01T10:20:00.000Z"
    }
  ]
}`,
    tryItPath: "/v1/agents",
  },
  {
    id: "list-phone-numbers",
    group: "account",
    title: "List Caller IDs / Phone Numbers",
    method: "GET",
    path: "/v1/phone-numbers",
    summary: "Retrieve all active phone numbers / SIP caller IDs assigned to your account.",
    description:
      "Pass a returned `id` as `phoneNumberId` when triggering outbound AI calls or minting an Embeddable Human Dialer token. If omitted, CallingAI automatically uses your default active number.",
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/phone-numbers" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `const res = await fetch("https://api.callingai.in/v1/phone-numbers", {
  headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` }
});
const { phoneNumbers } = await res.json();
console.log(phoneNumbers);`,
      python: `import requests

res = requests.get(
    "https://api.callingai.in/v1/phone-numbers",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)
print(res.json()["phoneNumbers"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/phone-numbers");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "phoneNumbers": [
    {
      "id": "ph_77c1d2e3",
      "phoneNumber": "+918071033840",
      "label": "India Sales Line",
      "status": "active"
    }
  ]
}`,
    tryItPath: "/v1/phone-numbers",
  },
  {
    id: "trigger-ai-call",
    group: "ai-calling",
    title: "Trigger Outbound AI Agent Call",
    method: "POST",
    path: "/v1/calls",
    summary: "Place an instant live phone call handled by your AI Voice Agent with custom lead variables and webhook callback.",
    description:
      "Immediately dials the destination phone number and connects the answered call to your chosen AI Agent. Any key/value pairs passed in `variables` are injected straight into your AI Agent's prompt (for example `{customer_name}`, `{order_id}`, `{amount}`) so the AI speaks with full personalized context.",
    params: [
      { name: "agentId", type: "string", required: true, description: "ID of the AI Agent from GET /v1/agents." },
      { name: "to", type: "string", required: true, description: "Destination phone number in E.164 format (e.g. +919876543210)." },
      { name: "phoneNumberId", type: "string", required: false, description: "Optional Caller ID from GET /v1/phone-numbers. Defaults to your primary number." },
      { name: "contactName", type: "string", required: false, description: "Customer's name (shown in Call History and passed to AI)." },
      { name: "variables", type: "object", required: false, description: "Dynamic key-value map injected into the AI prompt (e.g. { order_id: 'ORD-552', city: 'Mumbai' })." },
      { name: "webhookUrl", type: "string", required: false, description: "Optional per-call HTTPS webhook URL to receive the call.completed event." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/calls" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agt_91a2b3c4",
    "to": "+919876543210",
    "contactName": "Rahul Sharma",
    "variables": {
      "customer_name": "Rahul",
      "product": "Enterprise CRM Plan",
      "order_id": "ORD-8821"
    },
    "webhookUrl": "https://yourapp.com/webhooks/callingai"
  }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/calls", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.CALLINGAI_API_KEY}\`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    agentId: "agt_91a2b3c4",
    to: "+919876543210",
    contactName: "Rahul Sharma",
    variables: {
      customer_name: "Rahul",
      product: "Enterprise CRM Plan",
      order_id: "ORD-8821"
    },
    webhookUrl: "https://yourapp.com/webhooks/callingai"
  })
});
const call = await res.json();
console.log("Call started:", call.callId);`,
      python: `import requests

res = requests.post(
    "https://api.callingai.in/v1/calls",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"},
    json={
        "agentId": "agt_91a2b3c4",
        "to": "+919876543210",
        "contactName": "Rahul Sharma",
        "variables": {
            "customer_name": "Rahul",
            "product": "Enterprise CRM Plan",
            "order_id": "ORD-8821"
        },
        "webhookUrl": "https://yourapp.com/webhooks/callingai"
    }
)
print(res.json())`,
      php: `<?php
$payload = json_encode([
  "agentId" => "agt_91a2b3c4",
  "to" => "+919876543210",
  "contactName" => "Rahul Sharma",
  "variables" => [
    "customer_name" => "Rahul",
    "product" => "Enterprise CRM Plan",
    "order_id" => "ORD-8821"
  ]
]);
$ch = curl_init("https://api.callingai.in/v1/calls");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer cai_live_YOUR_API_KEY",
    "Content-Type: application/json"
  ],
  CURLOPT_POSTFIELDS => $payload
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "callId": "2023f8a1-96d9-419a-bba3-b881c02bdac5",
  "sipCallId": "out-8f12c9a1@87.232.72.220",
  "status": "dialing",
  "from": "+918071033840",
  "to": "+919876543210",
  "agentId": "agt_91a2b3c4"
}`,
  },
  {
    id: "auto-call-setup",
    group: "ai-calling",
    title: "Auto-Call Setup (Website Lead & Order Automation)",
    method: "GUIDE",
    summary: "Automatically call new website leads within 3 seconds of form submission, or confirm COD e-commerce orders with zero human effort.",
    description:
      "To build an Auto-Call workflow on your website or app: (1) Capture the customer's phone number on your website form / checkout / CRM trigger. (2) From your backend, call `POST /v1/calls` with your `agentId`, the customer's phone, and custom `variables`. (3) Listen for the signed `call.completed` webhook to receive the transcript, AI summary, lead score (`hot`/`warm`/`cold`), and recording link — then automatically update your CRM or send a WhatsApp follow-up!",
    callout: {
      type: "tip",
      title: "Pro Tip: Check Balance Before Bulk Auto-Calling",
      body: "Before launching a batch of 50+ auto-calls, call GET /v1/balance to confirm you have enough credits, and space requests 500ms–1000ms apart for smooth concurrency.",
    },
    code: {
      curl: `# Example: Triggered automatically when a user submits your website contact form
curl -X POST "https://api.callingai.in/v1/calls" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agentId": "agt_lead_qualifier",
    "to": "+919876543210",
    "contactName": "Priya Verma",
    "variables": {
      "source": "Website Pricing Page",
      "interest": "2BHK Flat in Pune",
      "budget": "80 Lakhs"
    }
  }'`,
      node: `// Express / Next.js Website Lead Form Handler -> Instant Auto-Call
app.post("/api/lead-form", async (req, res) => {
  const { name, phone, service } = req.body;

  // 1. Save lead in your DB first
  // 2. Trigger CallingAI Auto-Call within 2 seconds!
  const callRes = await fetch("https://api.callingai.in/v1/calls", {
    method: "POST",
    headers: {
      "Authorization": \`Bearer \${process.env.CALLINGAI_API_KEY}\`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      agentId: process.env.CALLINGAI_AGENT_ID,
      to: phone,
      contactName: name,
      variables: { customer_name: name, requested_service: service }
    })
  });

  const call = await callRes.json();
  res.json({ ok: true, autoCallId: call.callId });
});`,
      python: `# FastAPI / Django Website Lead -> Instant Auto-Call
@app.post("/api/lead-form")
def handle_lead(lead: LeadForm):
    res = requests.post(
        "https://api.callingai.in/v1/calls",
        headers={"Authorization": f"Bearer {os.environ['CALLINGAI_API_KEY']}"},
        json={
            "agentId": os.environ["CALLINGAI_AGENT_ID"],
            "to": lead.phone,
            "contactName": lead.name,
            "variables": {"customer_name": lead.name, "service": lead.service}
        }
    )
    return {"ok": True, "autoCall": res.json()}`,
      php: `<?php
// WordPress / Laravel / PHP Form Submit -> Instant Auto-Call
$ch = curl_init("https://api.callingai.in/v1/calls");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer " . getenv("CALLINGAI_API_KEY"),
    "Content-Type: application/json"
  ],
  CURLOPT_POSTFIELDS => json_encode([
    "agentId" => getenv("CALLINGAI_AGENT_ID"),
    "to" => $_POST["phone"],
    "contactName" => $_POST["name"],
    "variables" => ["customer_name" => $_POST["name"]]
  ])
]);
$result = json_decode(curl_exec($ch), true);`,
    },
  },
  {
    id: "hangup-call",
    group: "ai-calling",
    title: "Hang Up an Active Call",
    method: "POST",
    path: "/v1/calls/:id/hangup",
    summary: "Programmatically terminate an active live call by its Call ID or SIP Call-ID.",
    description:
      "Immediately ends an in-progress AI or Human call. Useful for implementing a live 'End Call' button in your custom supervisor dashboard.",
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/calls/2023f8a1-96d9-419a-bba3-b881c02bdac5/hangup" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `await fetch(\`https://api.callingai.in/v1/calls/\${callId}/hangup\`, {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` }
});`,
      python: `requests.post(
    f"https://api.callingai.in/v1/calls/{call_id}/hangup",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/calls/{$callId}/hangup");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "callId": "2023f8a1-96d9-419a-bba3-b881c02bdac5"
}`,
  },
  {
    id: "call-details",
    group: "recordings",
    title: "Get Call History, Transcript & AI Insights",
    method: "GET",
    path: "/v1/calls/:id",
    summary: "Retrieve full call details, duration, credits used, transcript, AI summary, sentiment, lead classification, and recording status.",
    description:
      "Call `GET /v1/calls` to list recent calls (with `?limit=50&status=completed`) or `GET /v1/calls/:id` for a single call's complete AI analysis. Every answered AI and Human Dialer call automatically receives a transcript, 2-sentence AI summary, sentiment (`positive`, `neutral`, `negative`), and lead score (`hot`, `warm`, `cold`, `lost`, `completed`).",
    queryParams: [
      { name: "limit", type: "number", required: false, description: "For GET /v1/calls: max records to return (1–100, default 25)." },
      { name: "status", type: "string", required: false, description: "For GET /v1/calls: filter by completed, failed, no-answer, etc." },
    ],
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/calls/2023f8a1-96d9-419a-bba3-b881c02bdac5" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY"`,
      node: `const res = await fetch(\`https://api.callingai.in/v1/calls/\${callId}\`, {
  headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` }
});
const call = await res.json();
console.log(call.aiSummary, call.sentiment, call.classification, call.hasRecording);`,
      python: `res = requests.get(
    f"https://api.callingai.in/v1/calls/{call_id}",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)
call = res.json()
print("Summary:", call["aiSummary"])
print("Lead Score:", call["classification"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/calls/{$callId}");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
$call = json_decode(curl_exec($ch), true);
echo $call["aiSummary"];`,
    },
    responseJson: `{
  "id": "2023f8a1-96d9-419a-bba3-b881c02bdac5",
  "direction": "outbound",
  "from": "+918071033840",
  "to": "+919876543210",
  "status": "completed",
  "durationSeconds": 64,
  "minutesDeducted": 2,
  "audioTier": "standard",
  "transcript": "Agent: Hello Rahul...\\nCustomer: Yes, please book a demo for tomorrow at 4 PM.",
  "aiSummary": "Rahul expressed strong interest in the Enterprise CRM Plan and requested a demo tomorrow at 4 PM.",
  "sentiment": "positive",
  "classification": "hot",
  "hasRecording": true,
  "recordingEndpoint": "/v1/calls/2023f8a1-96d9-419a-bba3-b881c02bdac5/recording",
  "startedAt": "2026-12-03T06:25:17.742Z",
  "endedAt": "2026-12-03T06:26:21.976Z"
}`,
    tryItPath: "/v1/calls?limit=5",
  },
  {
    id: "call-recording",
    group: "recordings",
    title: "Stream or Download Call Recording (MP3)",
    method: "GET",
    path: "/v1/calls/:id/recording",
    summary: "Stream or download the dual-track 24 kbps MP3 audio recording of any AI or Human Dialer call.",
    description:
      "Returns the raw `audio/mpeg` MP3 recording directly from secure cloud storage. To play recordings inside your own website's `<audio controls>` player without exposing your API key, create a tiny proxy route on your backend that streams this endpoint to your logged-in user.",
    callout: {
      type: "tip",
      title: "Frontend Audio Player Pattern",
      body: "Point your frontend <audio src='/my-app/recordings/CALL_ID.mp3' controls /> to your own backend route, which fetches https://api.callingai.in/v1/calls/CALL_ID/recording with your Bearer API key and pipes the MP3 buffer straight to the browser.",
    },
    code: {
      curl: `curl -X GET "https://api.callingai.in/v1/calls/2023f8a1-96d9-419a-bba3-b881c02bdac5/recording" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  --output call-recording.mp3`,
      node: `// Express backend proxy for safe browser <audio> playback
app.get("/my-app/recordings/:callId.mp3", async (req, res) => {
  const upstream = await fetch(
    \`https://api.callingai.in/v1/calls/\${req.params.callId}/recording\`,
    { headers: { Authorization: \`Bearer \${process.env.CALLINGAI_API_KEY}\` } }
  );
  if (!upstream.ok) return res.status(404).end();
  res.setHeader("Content-Type", "audio/mpeg");
  const buf = Buffer.from(await upstream.arrayBuffer());
  res.send(buf);
});`,
      python: `import requests

res = requests.get(
    f"https://api.callingai.in/v1/calls/{call_id}/recording",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"}
)
with open("call-recording.mp3", "wb") as f:
    f.write(res.content)`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/calls/{$callId}/recording");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer cai_live_YOUR_API_KEY"]
]);
$mp3 = curl_exec($ch);
header("Content-Type: audio/mpeg");
echo $mp3;`,
    },
  },
  {
    id: "embed-dialer",
    group: "dialer",
    title: "Embed Human Call Dialer in Your Website / CRM",
    method: "POST",
    path: "/v1/dialer/token",
    summary: "Generate a secure, short-lived embed URL so your staff can make live browser-to-phone human calls (with recording & transfer) right inside your own website or CRM.",
    description:
      "Calls `POST /v1/dialer/token` from your backend to mint a signed 60-minute dialer token and ready-to-render `embedUrl` / `iframeHtml`. Your agents never need a CallingAI login — they just click Call in the embedded dialer (billed at 1 credit/min, with automatic MP3 recording & AI summary).",
    params: [
      { name: "to", type: "string", required: false, description: "Pre-fill the customer's phone number in the dialer." },
      { name: "contactName", type: "string", required: false, description: "Customer's display name shown on the dialer screen." },
      { name: "agentLabel", type: "string", required: false, description: "Optional staff/agent name badge." },
      { name: "phoneNumberId", type: "string", required: false, description: "Optional Caller ID from GET /v1/phone-numbers." },
      { name: "ttlMinutes", type: "number", required: false, description: "Token expiry in minutes (default 60)." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/dialer/token" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": "+919876543210",
    "contactName": "Rahul Sharma",
    "agentLabel": "Sales Desk 1",
    "ttlMinutes": 60
  }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/dialer/token", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.CALLINGAI_API_KEY}\`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    to: "+919876543210",
    contactName: "Rahul Sharma",
    ttlMinutes: 60
  })
});
const { embedUrl, iframeHtml } = await res.json();
// Render <iframe src={embedUrl} allow="microphone; autoplay" /> in your CRM!`,
      python: `res = requests.post(
    "https://api.callingai.in/v1/dialer/token",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"},
    json={"to": "+919876543210", "contactName": "Rahul Sharma", "ttlMinutes": 60}
)
print(res.json()["embedUrl"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/dialer/token");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer cai_live_YOUR_API_KEY",
    "Content-Type: application/json"
  ],
  CURLOPT_POSTFIELDS => json_encode(["to" => "+919876543210", "contactName" => "Rahul Sharma"])
]);
$data = json_decode(curl_exec($ch), true);
echo $data["iframeHtml"];`,
    },
    responseJson: `{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "expiresInSeconds": 3600,
  "embedUrl": "https://callingai.in/embed/dialer?token=eyJ...&to=%2B919876543210",
  "iframeHtml": "<iframe src=\\"...\\" allow=\\"microphone; autoplay\\" style=\\"width:390px;height:590px;border:0;border-radius:24px;\\"></iframe>",
  "ratePerMinute": 1
}`,
  },
  {
    id: "whatsapp-send",
    group: "whatsapp",
    title: "Send WhatsApp Message (Template / Text / Media)",
    method: "POST",
    path: "/v1/whatsapp/send",
    summary: "Send WhatsApp Template, Text, or Media messages via the WhatsApp API connected in your CallingAI panel.",
    description:
      "Once you connect your WhatsApp API in CallingAI → WhatsApp, your external website or backend can trigger WhatsApp messages using the exact same CallingAI API key.",
    params: [
      { name: "phoneNumber", type: "string", required: true, description: "Recipient number with country code (e.g. 919876543210)." },
      { name: "messageType", type: "string", required: true, description: "\"template\", \"text\", or \"media\"." },
      { name: "templateName", type: "string", required: false, description: "Required when messageType is \"template\"." },
      { name: "templateLanguage", type: "string", required: false, description: "Template language code (default \"en\")." },
      { name: "field1 / field2 / field3 / field4", type: "string", required: false, description: "Optional template body variables." },
      { name: "messageBody", type: "string", required: false, description: "Required when messageType is \"text\" (24h window)." },
      { name: "mediaType / mediaUrl / caption", type: "string", required: false, description: "Required when messageType is \"media\" (image, video, document, audio)." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/whatsapp/send" \\
  -H "Authorization: Bearer cai_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "phoneNumber": "919876543210",
    "messageType": "template",
    "templateName": "post_call_followup",
    "templateLanguage": "en",
    "field1": "Rahul",
    "field2": "Your demo is booked for 4 PM"
  }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/whatsapp/send", {
  method: "POST",
  headers: {
    "Authorization": \`Bearer \${process.env.CALLINGAI_API_KEY}\`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({
    phoneNumber: "919876543210",
    messageType: "template",
    templateName: "post_call_followup",
    templateLanguage: "en",
    field1: "Rahul"
  })
});
console.log(await res.json());`,
      python: `res = requests.post(
    "https://api.callingai.in/v1/whatsapp/send",
    headers={"Authorization": "Bearer cai_live_YOUR_API_KEY"},
    json={
        "phoneNumber": "919876543210",
        "messageType": "template",
        "templateName": "post_call_followup",
        "templateLanguage": "en",
        "field1": "Rahul"
    }
)
print(res.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/whatsapp/send");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Authorization: Bearer cai_live_YOUR_API_KEY",
    "Content-Type: application/json"
  ],
  CURLOPT_POSTFIELDS => json_encode([
    "phoneNumber" => "919876543210",
    "messageType" => "template",
    "templateName" => "post_call_followup",
    "templateLanguage" => "en",
    "field1" => "Rahul"
  ])
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "logId": "a1b2c3d4-...",
  "wamid": "wamid.HBgMOTE5ODc2NTQzMjEw...",
  "message": "WhatsApp message sent successfully!"
}`,
  },
  {
    id: "webhooks",
    group: "webhooks",
    title: "Post-Call Webhooks & HMAC Signature",
    method: "WEBHOOK",
    summary: "Receive real-time signed HTTPS POST notifications the moment any AI or Human call completes or fails.",
    description:
      "Configure your Webhook URL in CallingAI → API & Webhooks (or pass `webhookUrl` per call). Every webhook request includes `X-CallingAI-Timestamp` and `X-CallingAI-Signature` (`sha256=HMAC_SHA256(secret, timestamp + '.' + rawBody)`) so your backend can cryptographically verify the request came from CallingAI.",
    code: {
      curl: `# Headers sent by CallingAI to your webhook endpoint:
# Content-Type: application/json
# X-CallingAI-Event: call.completed
# X-CallingAI-Timestamp: 1733210000
# X-CallingAI-Signature: sha256=9f8e7d6c5b4a...`,
      node: `import crypto from "crypto";

app.post("/webhooks/callingai", express.raw({ type: "application/json" }), (req, res) => {
  const sig = req.headers["x-callingai-signature"];
  const ts = req.headers["x-callingai-timestamp"];
  const expected = "sha256=" + crypto
    .createHmac("sha256", process.env.CALLINGAI_WEBHOOK_SECRET)
    .update(\`\${ts}.\${req.body.toString("utf8")}\`)
    .digest("hex");

  if (sig !== expected) return res.status(401).send("Invalid signature");

  const evt = JSON.parse(req.body.toString("utf8"));
  console.log("Call finished:", evt.data.callId, evt.data.durationSeconds, evt.data.transcript);
  res.json({ received: true });
});`,
      python: `import hmac, hashlib

def verify_webhook(raw_body: bytes, timestamp: str, signature: str, secret: str) -> bool:
    msg = f"{timestamp}.{raw_body.decode('utf-8')}".encode("utf-8")
    expected = "sha256=" + hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)`,
      php: `<?php
$rawBody = file_get_contents("php://input");
$ts = $_SERVER["HTTP_X_CALLINGAI_TIMESTAMP"] ?? "";
$sig = $_SERVER["HTTP_X_CALLINGAI_SIGNATURE"] ?? "";
$expected = "sha256=" . hash_hmac("sha256", $ts . "." . $rawBody, getenv("CALLINGAI_WEBHOOK_SECRET"));
if (!hash_equals($expected, $sig)) {
  http_response_code(401);
  exit("Invalid signature");
}
$event = json_decode($rawBody, true);`,
    },
    responseJson: `{
  "id": "evt_91a2b3c4d5",
  "event": "call.completed",
  "timestamp": "2026-12-03T06:26:22.000Z",
  "data": {
    "callId": "2023f8a1-96d9-419a-bba3-b881c02bdac5",
    "agentName": "Roomway Concierge AI",
    "direction": "outbound",
    "from": "+918071033840",
    "to": "+919876543210",
    "status": "completed",
    "durationSeconds": 64,
    "minutesDeducted": 2,
    "wasTransferred": false,
    "transcript": "Agent: Hello...\\nCustomer: Sure, let's proceed.",
    "variables": { "order_id": "ORD-8821" }
  }
}`,
  },
  {
    id: "call-transfer",
    group: "ai-calling",
    title: "Warm Call Transfer to Human Agent",
    method: "POST",
    path: "/v1/calls/{call_id}/transfer",
    summary: "Dynamically set a per-call transferNumber on POST /v1/calls, or trigger an immediate live warm transfer of any active call to a human agent.",
    description:
      "You can pass `transferNumber` (or `transferTo`) directly inside `POST /v1/calls` so the AI agent knows which human number to transfer to for that specific call, OR call `POST /v1/calls/{call_id}/transfer` at any time during an active call from your Admin Panel to bridge the caller directly to a human agent.",
    callout: {
      type: "tip",
      title: "Two Ways to Transfer",
      body: "1) Pass `transferNumber` in POST /v1/calls (or PATCH /v1/agents/{id}) so the AI transfers automatically when asked. 2) Call POST /v1/calls/{call_id}/transfer from your Admin Panel to force an immediate live transfer.",
    },
    params: [
      { name: "transferNumber", type: "string", required: true, description: "Human agent phone number in E.164 format (e.g. +919876543210). Also accepts alias `transferTo`." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/calls/CALL_ID_HERE/transfer" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "transferNumber": "+919876543210" }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/calls/CALL_ID_HERE/transfer", {
  method: "POST",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ transferNumber: "+919876543210" }),
});
const data = await res.json();`,
      python: `import requests
r = requests.post(
    "https://api.callingai.in/v1/calls/CALL_ID_HERE/transfer",
    headers={"Authorization": "Bearer sk_live_YOUR_API_KEY"},
    json={"transferNumber": "+919876543210"},
)
print(r.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/calls/CALL_ID_HERE/transfer");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer sk_live_YOUR_API_KEY", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["transferNumber" => "+919876543210"]),
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "callId": "out-7a8b9c...@87.232.72.220",
  "dbCallId": "2023f8a1-96d9-419a-bba3-b881c02bdac5",
  "transferredTo": "+919876543210"
}`,
  },
  {
    id: "agent-update",
    group: "ai-calling",
    title: "Fetch & Update Agent (Auto-Fetch Name, Transfer & Pre-Call Webhook)",
    method: "PATCH",
    path: "/v1/agents/{agent_id}",
    summary: "Auto-fetch agent name and config via GET /v1/agents or GET /v1/agents/{id}, and dynamically update transferPhoneNumber, preCallWebhookUrl, prompt, or greeting via PATCH /v1/agents/{id}.",
    description:
      "Every call list (`GET /v1/calls`), call detail (`GET /v1/calls/{id}`), active call (`GET /v1/calls/active`), and webhook payload now automatically includes `agentName`. Use `PATCH /v1/agents/{id}` from your Admin Panel to update the agent's human transfer number or Inbound Pre-Call Context Webhook URL anytime.",
    params: [
      { name: "name", type: "string", description: "Updated display name for the AI agent." },
      { name: "transferEnabled", type: "boolean", description: "Enable or disable warm call transfer for this agent." },
      { name: "transferPhoneNumber", type: "string", description: "Default human agent number in E.164 format (alias: `transferNumber`)." },
      { name: "preCallWebhookUrl", type: "string", description: "HTTPS endpoint called on every inbound call BEFORE the AI speaks to fetch live customer/booking JSON." },
      { name: "preCallWebhookSecret", type: "string", description: "Optional HMAC-SHA256 signing secret sent in X-Webhook-Signature." },
      { name: "flowId", type: "string | null", description: "Pass `null` (or `disableWorkflow: true`) to detach any CallingAI template workflow and run in pure System Prompt + External DB mode. Automatically detached when pushing `systemPrompt`, `firstMessage`, or `preCallWebhookUrl`." },
      { name: "firstMessage", type: "string", description: "Opening greeting spoken by the AI agent." },
    ],
    code: {
      curl: `curl -X PATCH "https://api.callingai.in/v1/agents/AGENT_ID_HERE" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "transferEnabled": true,
    "transferPhoneNumber": "+919876543210",
    "preCallWebhookUrl": "https://your-backend.com/api/callingai/inbound-context",
    "preCallWebhookSecret": "whsec_your_secret"
  }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/agents/AGENT_ID_HERE", {
  method: "PATCH",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    transferEnabled: true,
    transferPhoneNumber: "+919876543210",
    preCallWebhookUrl: "https://your-backend.com/api/callingai/inbound-context",
    preCallWebhookSecret: "whsec_your_secret",
  }),
});
const data = await res.json();`,
      python: `import requests
r = requests.patch(
    "https://api.callingai.in/v1/agents/AGENT_ID_HERE",
    headers={"Authorization": "Bearer sk_live_YOUR_API_KEY"},
    json={
        "transferEnabled": True,
        "transferPhoneNumber": "+919876543210",
        "preCallWebhookUrl": "https://your-backend.com/api/callingai/inbound-context",
    },
)
print(r.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/agents/AGENT_ID_HERE");
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => "PATCH",
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer sk_live_YOUR_API_KEY", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["transferPhoneNumber" => "+919876543210", "preCallWebhookUrl" => "https://your-backend.com/api/callingai/inbound-context"]),
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "agent": {
    "id": "agt_12345",
    "name": "Roomway Concierge AI",
    "language": "hi",
    "transferEnabled": true,
    "transferPhoneNumber": "+919876543210",
    "preCallWebhookUrl": "https://your-backend.com/api/callingai/inbound-context",
    "isActive": true
  }
}`,
  },
  {
    id: "inbound-precall-webhook",
    group: "webhooks",
    title: "Inbound Pre-Call Context Webhook (Direct Dial Lookup)",
    method: "WEBHOOK",
    path: "POST {your_preCallWebhookUrl}",
    summary: "When a customer dials your SIP/landline number directly, CallingAI queries your backend with the caller's phone number BEFORE the AI speaks and injects your live customer, booking, and transaction JSON.",
    description:
      "Configure `preCallWebhookUrl` via `PATCH /v1/agents/{id}`. When an inbound call arrives, CallingAI sends a `POST` request (2.5s timeout) containing `callerNumber` and `dialedNumber`. Return JSON with `variables` (and optionally `contactName`, `transferNumber`, `firstMessage`, or `customPrompt`) — CallingAI injects all fields into the AI context before answering.",
    callout: {
      type: "info",
      title: "Fast 2.5s Timeout Safety",
      body: "If your server responds within 2.5s, the AI greets the caller using their live Firestore/CRM booking data. If your server is slow or offline, the call still answers smoothly using the default agent prompt.",
    },
    code: {
      curl: `# Request CallingAI sends to YOUR server on every inbound call:
# POST https://your-backend.com/api/callingai/inbound-context
# X-Webhook-Event: call.inbound.pre_call
# X-Webhook-Signature: sha256=...
{
  "event": "call.inbound.pre_call",
  "callId": "b7c8d9...",
  "callerNumber": "+919876543210",
  "dialedNumber": "+918071033840",
  "agentId": "agt_12345",
  "agentName": "Roomway Concierge AI"
}`,
      node: `// Your backend endpoint (e.g. Firebase / Express / Next.js)
app.post("/api/callingai/inbound-context", async (req, res) => {
  const { callerNumber } = req.body;
  const booking = await db.collection("bookings").where("phone", "==", callerNumber).limit(1).get();

  res.json({
    contactName: "Rahul Sharma",
    transferNumber: "+919800011111",
    firstMessage: "Namaste Rahul ji, welcome to Roomway! Are you calling about your Goa booking RW-1042?",
    variables: {
      customer_name: "Rahul Sharma",
      booking_id: "RW-1042",
      property: "Goa Beach Villa",
      check_in: "2026-12-10",
      payment_status: "Paid (₹12,500)"
    }
  });
});`,
      python: `@app.post("/api/callingai/inbound-context")
def inbound_context(payload: dict):
    caller = payload.get("callerNumber")
    return {
        "contactName": "Rahul Sharma",
        "transferNumber": "+919800011111",
        "variables": {
            "customer_name": "Rahul Sharma",
            "booking_id": "RW-1042",
            "payment_status": "Paid"
        }
    }`,
      php: `<?php
$payload = json_decode(file_get_contents("php://input"), true);
header("Content-Type: application/json");
echo json_encode([
  "contactName" => "Rahul Sharma",
  "transferNumber" => "+919800011111",
  "variables" => ["booking_id" => "RW-1042", "payment_status" => "Paid"]
]);`,
    },
    responseJson: `{
  "contactName": "Rahul Sharma",
  "transferNumber": "+919800011111",
  "firstMessage": "Namaste Rahul ji! Are you calling about booking RW-1042?",
  "variables": {
    "customer_name": "Rahul Sharma",
    "booking_id": "RW-1042",
    "property": "Goa Beach Villa",
    "payment_status": "Paid"
  }
}`,
  },
  {
    id: "embed-live-monitor",
    group: "dialer",
    title: "Embeddable Live Call Monitor & Human Takeover",
    method: "POST",
    path: "/v1/live-monitor/embed-token",
    summary: "Generate a signed embed URL & iframe so supervisors can silently listen to active AI calls, warm-transfer, or click Take Over Call directly inside your Admin Panel.",
    description:
      "Mint a short-lived signed token (up to 24 hours) via `POST /v1/live-monitor/embed-token` and embed `embedUrl` in an `<iframe>` with `allow=\"microphone; autoplay\"`. You can also fetch live active calls programmatically via `GET /v1/calls/active`.",
    params: [
      { name: "ttlMinutes", type: "number", description: "Token validity in minutes (default 60, max 1440)." },
      { name: "supervisorLabel", type: "string", description: "Optional supervisor name displayed inside the embedded monitor header." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/live-monitor/embed-token" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "ttlMinutes": 120, "supervisorLabel": "Roomway Desk" }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/live-monitor/embed-token", {
  method: "POST",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ ttlMinutes: 120, supervisorLabel: "Roomway Desk" }),
});
const { embedUrl, iframeHtml } = await res.json();`,
      python: `import requests
r = requests.post(
    "https://api.callingai.in/v1/live-monitor/embed-token",
    headers={"Authorization": "Bearer sk_live_YOUR_API_KEY"},
    json={"ttlMinutes": 120, "supervisorLabel": "Roomway Desk"},
)
print(r.json()["embedUrl"])`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/live-monitor/embed-token");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer sk_live_YOUR_API_KEY", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["ttlMinutes" => 120, "supervisorLabel" => "Roomway Desk"]),
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "token": "eyJ1aWQi...",
  "expiresInSeconds": 7200,
  "expiresAt": "2026-12-04T08:00:00.000Z",
  "embedUrl": "https://callingai.in/embed/live-monitor?token=eyJ1aWQi...",
  "iframeHtml": "<iframe src=\\"https://callingai.in/embed/live-monitor?token=...\\" allow=\\"microphone; autoplay\\" style=\\"width:100%;height:680px;border:0;border-radius:16px;overflow:hidden;\\"></iframe>"
}`,
  },
  {
    id: "phone-number-routing",
    group: "ai-calling",
    title: "Assign Inbound Phone Number Routing",
    method: "PATCH",
    path: "/v1/phone-numbers/{id}",
    summary: "Programmatically assign or update which AI Agent handles inbound calls on a phone number from your Admin Panel.",
    description:
      "List your phone numbers via `GET /v1/phone-numbers`, then call `PATCH /v1/phone-numbers/{id}` with `agentId` to route all incoming calls on that number directly to your chosen AI agent.",
    params: [
      { name: "agentId", type: "string | null", required: true, description: "Target AI Agent ID to handle inbound calls on this number (or null to unassign)." },
      { name: "label", type: "string", description: "Optional friendly label for this line." },
    ],
    code: {
      curl: `curl -X PATCH "https://api.callingai.in/v1/phone-numbers/PHONE_ID_HERE" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "agentId": "AGENT_ID_HERE", "label": "Roomway Inbound Desk" }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/phone-numbers/PHONE_ID_HERE", {
  method: "PATCH",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ agentId: "AGENT_ID_HERE", label: "Roomway Inbound Desk" }),
});
const data = await res.json();`,
      python: `import requests
r = requests.patch(
    "https://api.callingai.in/v1/phone-numbers/PHONE_ID_HERE",
    headers={"Authorization": "Bearer sk_live_YOUR_API_KEY"},
    json={"agentId": "AGENT_ID_HERE"},
)
print(r.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/phone-numbers/PHONE_ID_HERE");
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => "PATCH",
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer sk_live_YOUR_API_KEY", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["agentId" => "AGENT_ID_HERE"]),
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "phoneNumber": {
    "id": "607c0808-3e59-4442-aa98-cc6228b830c4",
    "phoneNumber": "+918071033840",
    "label": "Roomway Inbound Desk",
    "agentId": "162df517-0916-4387-abc0-92a821d461ac",
    "agentName": "Sima Roy"
  }
}`,
  },
  {
    id: "mid-call-tools",
    group: "ai-calling",
    title: "Mid-Call Dynamic HTTP Tools (Function Calling)",
    method: "POST",
    path: "/v1/agents/{agent_id}/tools",
    summary: "Register custom HTTP webhooks/tools on an agent so the AI can query your database mid-call (e.g., when a caller speaks a Booking ID from a different phone number).",
    description:
      "Use `GET /v1/agents/{id}/tools`, `POST /v1/agents/{id}/tools`, and `DELETE /v1/agents/{id}/tools/{toolId}` to manage live function-calling tools. During a call, Gemini automatically invokes your HTTPS endpoint with the spoken parameters and uses your JSON response in real time.",
    params: [
      { name: "name", type: "string", required: true, description: "Lowercase snake_case tool name (e.g. `lookup_booking`)." },
      { name: "description", type: "string", required: true, description: "Clear instruction telling the AI when to call this tool." },
      { name: "method", type: "string", description: "`POST` (default) or `GET`." },
      { name: "url", type: "string", required: true, description: "Your HTTPS API endpoint." },
      { name: "headers", type: "object", description: "Optional auth headers (e.g. `{ \"Authorization\": \"Bearer ...\" }`)." },
      { name: "parameters", type: "array", description: "List of `{ name, type: \"STRING\"|\"NUMBER\"|\"BOOLEAN\", description, required }`." },
    ],
    code: {
      curl: `curl -X POST "https://api.callingai.in/v1/agents/AGENT_ID_HERE/tools" \\
  -H "Authorization: Bearer sk_live_YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "name": "lookup_booking",
    "description": "Look up a Roomway hotel booking in Firestore by booking ID when the caller speaks it.",
    "method": "POST",
    "url": "https://your-backend.com/api/bookings/lookup",
    "parameters": [
      { "name": "booking_id", "type": "STRING", "description": "Roomway Booking ID e.g. RW-1042", "required": true }
    ]
  }'`,
      node: `const res = await fetch("https://api.callingai.in/v1/agents/AGENT_ID_HERE/tools", {
  method: "POST",
  headers: {
    "Authorization": "Bearer sk_live_YOUR_API_KEY",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    name: "lookup_booking",
    description: "Look up a Roomway booking by booking_id.",
    method: "POST",
    url: "https://your-backend.com/api/bookings/lookup",
    parameters: [{ name: "booking_id", type: "STRING", description: "Booking ID", required: true }],
  }),
});
const data = await res.json();`,
      python: `import requests
r = requests.post(
    "https://api.callingai.in/v1/agents/AGENT_ID_HERE/tools",
    headers={"Authorization": "Bearer sk_live_YOUR_API_KEY"},
    json={
        "name": "lookup_booking",
        "description": "Look up a booking by booking_id.",
        "method": "POST",
        "url": "https://your-backend.com/api/bookings/lookup",
        "parameters": [{"name": "booking_id", "type": "STRING", "description": "Booking ID", "required": True}],
    },
)
print(r.json())`,
      php: `<?php
$ch = curl_init("https://api.callingai.in/v1/agents/AGENT_ID_HERE/tools");
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["Authorization: Bearer sk_live_YOUR_API_KEY", "Content-Type: application/json"],
  CURLOPT_POSTFIELDS => json_encode(["name" => "lookup_booking", "description" => "Look up booking", "url" => "https://your-backend.com/api/bookings/lookup"]),
]);
echo curl_exec($ch);`,
    },
    responseJson: `{
  "success": true,
  "tool": {
    "id": "b1c2d3...",
    "agent_id": "162df517-0916-4387-abc0-92a821d461ac",
    "name": "lookup_booking",
    "method": "POST",
    "url": "https://your-backend.com/api/bookings/lookup",
    "is_active": true
  }
}`,
  },
];
