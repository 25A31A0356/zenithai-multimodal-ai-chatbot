import { afterEach, describe, expect, it } from 'vitest';
import { aiSettings, env } from '../src/config/env';
import { toChatMessages } from '../src/services/ai.service';

const saved = { p: env.AI_PROVIDER, o: env.OPENAI_API_KEY, g: env.GROQ_API_KEY };
afterEach(() => {
  env.AI_PROVIDER = saved.p;
  env.OPENAI_API_KEY = saved.o;
  env.GROQ_API_KEY = saved.g;
});

describe('AI provider selection', () => {
  it('auto: none without keys, Groq with only a Groq key, OpenAI when its key is set', () => {
    env.AI_PROVIDER = 'auto';
    env.OPENAI_API_KEY = '';
    env.GROQ_API_KEY = '';
    expect(aiSettings().provider).toBe('none');

    env.GROQ_API_KEY = 'gsk_test';
    const groq = aiSettings();
    expect(groq).toEqual(
      expect.objectContaining({ provider: 'groq', api: 'chat', baseURL: 'https://api.groq.com/openai/v1', apiKey: 'gsk_test' }),
    );
    expect(groq.chatModel).toBe(env.GROQ_CHAT_MODEL);
    expect(groq.transcribeModel).toBe(env.GROQ_TRANSCRIBE_MODEL);

    env.OPENAI_API_KEY = 'sk_test';
    expect(aiSettings()).toEqual(expect.objectContaining({ provider: 'openai', api: 'responses', apiKey: 'sk_test' }));

    env.AI_PROVIDER = 'groq';
    expect(aiSettings().provider).toBe('groq');
  });
});

describe('Chat Completions message format', () => {
  it('maps system prompt, text turns and images', () => {
    const msgs = toChatMessages(
      [
        { role: 'user', text: 'Describe', images: ['data:image/jpeg;base64,AAA'] },
        { role: 'assistant', text: 'A red square.' },
        { role: 'user', text: 'Thanks' },
      ],
      'SYS',
    );
    expect(msgs).toEqual([
      { role: 'system', content: 'SYS' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } },
        ],
      },
      { role: 'assistant', content: 'A red square.' },
      { role: 'user', content: 'Thanks' },
    ]);
  });
});
