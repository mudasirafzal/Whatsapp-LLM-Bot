import { randomUUID } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import OpenAI from 'openai';
import pkg from 'whatsapp-web.js';
import { getMediaDir } from './paths.js';

const { MessageMedia } = pkg;

function getOpenAI() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  return new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

const MEDIA_DIR = getMediaDir();

mkdirSync(MEDIA_DIR, { recursive: true });

const IMAGE_TYPES = new Set(['image', 'sticker']);
const visionModel = process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini';
const imageModel = process.env.OPENAI_IMAGE_MODEL || 'dall-e-3';

export function isImageMessage(message) {
  return message.hasMedia && IMAGE_TYPES.has(message.type);
}

export function saveImageFile(base64, mimetype) {
  const ext = (mimetype?.split('/')[1] || 'jpg').replace('jpeg', 'jpg').split(';')[0];
  const filename = `${randomUUID()}.${ext}`;
  const fullPath = join(MEDIA_DIR, filename);
  writeFileSync(fullPath, Buffer.from(base64, 'base64'));
  return `media/${filename}`;
}

export async function downloadImageFromMessage(message) {
  if (!isImageMessage(message)) {
    return null;
  }

  try {
    const media = await message.downloadMedia();
    if (!media?.data || !media.mimetype?.startsWith('image/')) {
      return null;
    }
    return {
      base64: media.data,
      mimetype: media.mimetype,
      filename: media.filename || 'image.jpg',
    };
  } catch (err) {
    console.warn('Could not download image:', err.message);
    return null;
  }
}

export async function describeImage(image, caption = '') {
  if (!process.env.OPENAI_API_KEY) {
    return caption || 'shared an image';
  }

  const response = await getOpenAI().chat.completions.create({
    model: visionModel,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              'Describe this WhatsApp image briefly (1-2 sentences) for chat context.' +
              (caption ? ` The sender also wrote: "${caption}"` : ''),
          },
          {
            type: 'image_url',
            image_url: {
              url: `data:${image.mimetype};base64,${image.base64}`,
            },
          },
        ],
      },
    ],
    max_tokens: 150,
  });

  return response.choices[0]?.message?.content?.trim() || caption || 'shared an image';
}

export async function generateImage(prompt) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const response = await getOpenAI().images.generate({
    model: imageModel,
    prompt: prompt.slice(0, 1000),
    n: 1,
    size: '1024x1024',
    response_format: 'b64_json',
  });

  const b64 = response.data[0]?.b64_json;
  if (!b64) {
    throw new Error('Image generation returned empty data');
  }

  const mimetype = 'image/png';
  const mediaPath = saveImageFile(b64, mimetype);

  return {
    base64: b64,
    mimetype,
    mediaPath,
    MessageMedia: new MessageMedia(mimetype, b64, 'reply.png'),
  };
}

export function buildImageLabel(description, caption = '') {
  const desc = description?.trim() || 'shared an image';
  if (caption?.trim()) {
    return `[Image: ${desc}] ${caption.trim()}`;
  }
  return `[Image: ${desc}]`;
}

export function imageGenerationGloballyAllowed() {
  return process.env.ENABLE_IMAGE_REPLIES !== 'false';
}
