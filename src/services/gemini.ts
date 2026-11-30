export interface GeminiMessage {
  role: 'user' | 'model';
  parts: { text: string }[];
}

let cachedModelName: string | null = null;

// Dynamically discover which model is supported by the user's specific API key
async function discoverSupportedModel(apiKey: string): Promise<string> {
  if (cachedModelName) return cachedModelName;

  try {
    const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    if (listRes.ok) {
      const data = await listRes.json();
      const models = data.models || [];
      
      // Filter models that support generateContent
      const generateModels = models.filter((m: any) => 
        Array.isArray(m.supportedGenerationMethods) && 
        m.supportedGenerationMethods.includes('generateContent')
      );

      // Prioritize flash models, then any gemini model
      const preferred = 
        generateModels.find((m: any) => m.name.includes('flash') && !m.name.includes('vision') && !m.name.includes('embedding')) ||
        generateModels.find((m: any) => m.name.includes('gemini')) ||
        generateModels[0];

      if (preferred?.name) {
        // Strip 'models/' prefix if present or keep clean
        const name = String(preferred.name).replace(/^models\//, '');
        cachedModelName = name;
        console.log(`[UR_SPACE] Discovered active Gemini model: ${name}`);
        return name;
      }
    }
  } catch (e) {
    console.warn('[UR_SPACE] Auto-discovery of models failed, falling back to default list', e);
  }

  return 'gemini-1.5-flash-latest';
}

export async function askGemini(
  prompt: string, 
  canvasContext: string, 
  apiKey: string
): Promise<string> {
  if (!apiKey) {
    throw new Error('Please enter your Gemini API Key in the settings.');
  }

  const systemInstruction = `
You are the AI Co-Pilot for "UR_SPACE" - an infinite visual workspace for students and developers.
You assist the user with organizing their college life, studying, coding, and managing their canvas.
Current Canvas State:
${canvasContext}

Always be concise, structured, helpful, and polite. If the user asks you to generate or plan something, give actionable bullet points.
`;

  // First try the dynamically discovered model for this user's key
  const autoModel = await discoverSupportedModel(apiKey);
  const candidateList = Array.from(new Set([
    autoModel,
    'gemini-1.5-flash-latest',
    'gemini-2.0-flash-exp',
    'gemini-1.5-pro-latest',
    'gemini-pro'
  ]));

  let lastError = '';

  for (const model of candidateList) {
    try {
      const cleanModel = model.replace(/^models\//, '');
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent?key=${apiKey}`;
      
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${systemInstruction}\n\nUser Question:\n${prompt}` }]
            }
          ],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1000
          }
        })
      });

      if (response.ok) {
        const data = await response.json();
        const candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidate) {
          cachedModelName = cleanModel;
          return candidate;
        }
      } else {
        const errData = await response.json().catch(() => ({}));
        lastError = errData?.error?.message || response.statusText;
      }
    } catch (err: any) {
      lastError = err.message;
    }
  }

  throw new Error(lastError || 'Failed to reach Gemini API. Please check your API key.');
}
