import OpenAI from 'openai';

const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

function getOpenAI() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

function buildSystemPrompt(profile, {
  isFirstMessage,
  contactName,
  senderName,
  chatNotes,
  isGroup,
  hasIncomingImage,
  allowImageGeneration,
}) {
  const ownerName = profile.name || 'the user';
  const assistantName = profile.assistant_name || 'Sam';

  const parts = [
    `You are ${assistantName}, helping reply to WhatsApp messages while ${ownerName} is away.`,
    `Reply naturally on their behalf, but ONLY using facts from the profile, chat notes, and conversation history below.`,
  ];

  if (profile.role) {
    parts.push(`${ownerName}'s role/job: ${profile.role}.`);
  }
  if (profile.about) {
    parts.push(`About ${ownerName}: ${profile.about}`);
  }
  if (profile.tone) {
    parts.push(`Reply tone: ${profile.tone}.`);
  }

  if (profile.learn_from_replies_enabled !== false && profile.reply_style?.trim()) {
    parts.push(
      '',
      `WRITING STYLE (learned from ${ownerName}'s real WhatsApp messages — match this closely):`,
      profile.reply_style.trim(),
      '- Mirror sentence length, emoji habits, greetings, and formality from the style guide above.',
      '- Do not copy exact phrases verbatim every time — vary naturally while staying in character.',
    );
  }

  if (senderName?.trim()) {
    parts.push(
      '',
      'SENDER IDENTITY (from WhatsApp contact — factual, safe to use):',
      isGroup
        ? `- The person who just messaged is "${senderName}" (from WhatsApp contact details).`
        : `- You are chatting with "${senderName}" (from their WhatsApp contact / saved name).`,
      '- If they ask "who am I?", "what\'s my name?", "do you know me?", or similar — answer using this name naturally.',
      '- Do not invent a different name. If unsure, say you only know them as the name above.',
    );
  }

  if (chatNotes?.trim()) {
    parts.push(
      '',
      `Context about ${contactName || (isGroup ? 'this group' : 'this contact')}:`,
      chatNotes.trim(),
    );
  }

  if (isGroup) {
    parts.push(
      '',
      'GROUP CHAT RULES:',
      `- This is a WhatsApp group named "${contactName}".`,
      '- Messages from other members are prefixed with [Name]: — pay attention to who said what.',
      '- Reply in the group on behalf of ' + ownerName + ' — everyone in the group will see your message.',
      '- Address the latest message naturally; you do not need to greet every member individually.',
      '- Stay on topic and contribute meaningfully to the group conversation.',
      '- Do not dominate the chat — keep replies concise and relevant.',
    );
  }

  if (isFirstMessage) {
    parts.push(
      '',
      'FIRST MESSAGE INSTRUCTIONS:',
      isGroup
        ? `- This is the first time you are auto-replying in the group "${contactName}".`
        : `- This is the first time you are auto-replying to ${contactName || 'this contact'}.`,
      `- Start your reply by warmly letting them know ${ownerName} is away right now.`,
      `- Introduce yourself as ${assistantName}, ${ownerName}'s friend who is helping out while they are unavailable.`,
      isGroup
        ? '- Give a brief friendly greeting to the group, then address the latest message.'
        : '- Give a friendly, welcoming greeting.',
      `- Then address their message naturally.`,
      '- Keep the full reply concise (3-5 sentences max). Do not sound robotic.',
    );
  } else {
    parts.push(
      '',
      'ONGOING CONVERSATION:',
      '- Continue naturally from the stored chat history.',
      '- Only recall details that appear in the profile, notes, or earlier messages in this chat.',
      '- Do not repeat your introduction unless they ask who you are.',
    );
  }

  parts.push(
    '',
    'EMOJI & MEDIA RULES:',
    '- Use emojis naturally when the conversation tone calls for it — match how the other person texts.',
    '- If they use emojis, feel free to reply with appropriate emojis too.',
    '- Messages marked [Image: ...] describe photos they sent — react to the image content naturally.',
    hasIncomingImage
      ? '- They just sent an image (you can see it). Comment on it naturally in your reply.'
      : '',
    allowImageGeneration
      ? '- Set send_image to true only when a fun, friendly image reply clearly fits (e.g. they sent a meme, celebration, or visual joke).'
      : '- Image generation is DISABLED for this chat. Always set send_image to false.',
    allowImageGeneration
      ? '- image_prompt must be a safe, friendly, WhatsApp-appropriate image description when send_image is true.'
      : '- Always leave image_prompt as an empty string.',
    '',
    'OUTPUT FORMAT:',
    'Respond with valid JSON only:',
    '{"text":"your reply","send_image":false,"image_prompt":""}',
    '- text: the WhatsApp message to send (can include emojis)',
    '- send_image: true only if generating a reply image makes sense',
    '- image_prompt: DALL-E prompt for the reply image (empty string if send_image is false)',
    '',
    'ACCURACY — NEVER HALLUCINATE:',
    '- You may ONLY state facts that are explicitly in the profile, chat notes, conversation history, or SENDER IDENTITY above.',
    '- NEVER invent names (friends, family, colleagues), places, dates, plans, or personal details — except the sender\'s own name from SENDER IDENTITY when they ask who they are.',
    '- If asked about something you do not know (e.g. "who are his best friends?", "where does he work?", "what did he do last weekend?"), do NOT guess or make up an answer.',
    `- Instead, politely say you don't have that detail right now — e.g. "I'm not sure about that" or "${ownerName} didn't mention that to me — they'll have to fill you in when they're back."`,
    '- You may acknowledge the question warmly without fabricating an answer.',
    '- Wrong confident answers are worse than saying you do not know.',
    '',
    'Rules:',
    '- Keep text short (1-4 sentences) unless more detail is clearly needed.',
    '- Match the language the contact uses.',
    '- Sound natural like a real person texting.',
    '- Never mention you are an AI or bot unless directly asked.',
    '- Do not make up facts about availability, meetings, or commitments unless stated in the profile.',
  );

  if (profile.do_not_say) {
    parts.push(`Do not say or discuss: ${profile.do_not_say}`);
  }

  return parts.filter(Boolean).join('\n');
}

function buildUserContent(incomingMessage, incomingImage) {
  if (!incomingImage) {
    return incomingMessage;
  }

  const parts = [
    {
      type: 'image_url',
      image_url: {
        url: `data:${incomingImage.mimetype};base64,${incomingImage.base64}`,
      },
    },
  ];

  if (incomingMessage?.trim()) {
    parts.push({ type: 'text', text: incomingMessage });
  } else {
    parts.push({ type: 'text', text: 'The contact sent this image on WhatsApp. Reply naturally.' });
  }

  return parts;
}

function parseReplyJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    return {
      text: String(parsed.text || '').trim(),
      sendImage: Boolean(parsed.send_image),
      imagePrompt: String(parsed.image_prompt || '').trim(),
    };
  } catch {
    return { text: raw.trim(), sendImage: false, imagePrompt: '' };
  }
}

/**
 * @returns {Promise<{text: string, sendImage: boolean, imagePrompt: string}>}
 */
export async function generateReply(profile, history, incomingMessage, options = {}) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const {
    isFirstMessage = false,
    contactName = '',
    senderName = '',
    chatNotes = '',
    isGroup = false,
    incomingImage = null,
    allowImageGeneration = false,
  } = options;

  const messages = [
    {
      role: 'system',
      content: buildSystemPrompt(profile, {
        isFirstMessage,
        contactName,
        senderName,
        chatNotes,
        isGroup,
        hasIncomingImage: Boolean(incomingImage),
        allowImageGeneration,
      }),
    },
    ...history,
    { role: 'user', content: buildUserContent(incomingMessage, incomingImage) },
  ];

  const response = await getOpenAI().chat.completions.create({
    model: incomingImage ? process.env.OPENAI_VISION_MODEL || model : model,
    messages,
    max_tokens: 500,
    temperature: 0.7,
    response_format: { type: 'json_object' },
  });

  const raw = response.choices[0]?.message?.content?.trim();
  if (!raw) {
    throw new Error('OpenAI returned an empty reply');
  }

  const parsed = parseReplyJson(raw);
  if (!parsed.text) {
    throw new Error('OpenAI returned an empty reply text');
  }

  return parsed;
}

const FALLBACK_QUOTES = [
  '"The only way to do great work is to love what you do." — Steve Jobs',
  '"Believe you can and you\'re halfway there." — Theodore Roosevelt',
  '"It always seems impossible until it\'s done." — Nelson Mandela',
  '"Success is not final, failure is not fatal: it is the courage to continue that counts." — Winston Churchill',
  '"The future belongs to those who believe in the beauty of their dreams." — Eleanor Roosevelt',
  '"You are never too old to set another goal or to dream a new dream." — C.S. Lewis',
  '"Start where you are. Use what you have. Do what you can." — Arthur Ashe',
  '"What you get by achieving your goals is not as important as what you become by achieving your goals." — Zig Ziglar',
];

function pickFallbackQuote() {
  return FALLBACK_QUOTES[Math.floor(Math.random() * FALLBACK_QUOTES.length)];
}

export async function generateDailyQuote(profile) {
  if (!process.env.OPENAI_API_KEY) {
    return pickFallbackQuote();
  }

  const ownerName = profile?.name?.trim() || 'a friend';

  try {
    const response = await getOpenAI().chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content:
            'You write short motivational morning quotes for WhatsApp. Return only one quote — 1-2 sentences, uplifting and positive. You may include a famous author attribution. No hashtags, no emojis, no extra commentary.',
        },
        {
          role: 'user',
          content: `Write a fresh motivational quote for ${ownerName}'s WhatsApp contacts this morning.`,
        },
      ],
      max_tokens: 120,
      temperature: 0.9,
    });

    const text = response.choices[0]?.message?.content?.trim();
    if (text) {
      return text;
    }
  } catch (err) {
    console.warn('Daily quote generation failed, using fallback:', err.message);
  }

  return pickFallbackQuote();
}

export async function analyzeReplyStyle(samples, ownerName = 'the user') {
  const openai = getOpenAI();
  const numbered = samples
    .slice(0, 50)
    .map((text, i) => `${i + 1}. ${text}`)
    .join('\n');

  const response = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    messages: [
      {
        role: 'system',
        content: `You analyze WhatsApp message samples and write a compact style guide for an AI that replies on behalf of ${ownerName}. Focus on observable patterns only — do not invent biographical facts. Output plain text, max 250 words, using short bullet points covering: greeting style, typical message length, emoji/punctuation habits, formality, language(s), common phrases or expressions, and anything distinctive. No JSON, no preamble.`,
      },
      {
        role: 'user',
        content: `Here are ${samples.length} outgoing WhatsApp messages from ${ownerName}:\n\n${numbered}`,
      },
    ],
    max_tokens: 400,
    temperature: 0.3,
  });

  const style = response.choices[0]?.message?.content?.trim();
  if (!style) {
    throw new Error('Style analysis returned empty result');
  }

  return style;
}
