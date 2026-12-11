// The "understand" step: friendly small talk, spelling fixes and follow-ups.
import { describe, it, expect, afterEach } from 'vitest';
import { getAi, setAi } from '../src/ai';
import type { FakeProvider } from '../src/ai/fake';
import type { AiProvider } from '../src/ai/provider';
import { SYSTEM_PROMPT } from '../src/rag/answer';
import { UNDERSTAND_PROMPT, understand } from '../src/rag/understand';
import { fixture, newUser, uploadAndWait } from './helpers';

const fake = getAi() as FakeProvider;

afterEach(() => {
  setAi(fake);
  fake.rewrite = null;
});

async function chat(agent: Awaited<ReturnType<typeof newUser>>['agent']) {
  const id = (await agent.post('/api/conversations').send({})).body.conversation.id;
  return async (question: string) =>
    (await agent.post(`/api/conversations/${id}/messages`).send({ question })).body.answer;
}

describe('small talk', () => {
  it('replies warmly to greetings and thanks without searching or citing documents', async () => {
    const { agent } = await newUser();
    await uploadAndWait(agent, 'annual-report-tables.pdf', fixture('annual-report-tables.pdf'));
    const say = await chat(agent);
    const answerCalls = () => fake.requests.filter((r) => r.system === SYSTEM_PROMPT).length;
    const before = answerCalls();
    for (const msg of ['hi', 'Thank you!']) {
      const a = await say(msg);
      expect(a.status).toBe('ok');
      expect(a.citations).toEqual([]);
      expect(a.content).toMatch(/hello|documents/i);
    }
    expect(answerCalls()).toBe(before); // no document answer was generated
  });

  it('never lets a small-talk reply carry facts: a reply with a number goes through the documents', async () => {
    const stub: AiProvider = {
      embed: fake.embed.bind(fake),
      ocrPdfPage: fake.ocrPdfPage.bind(fake),
      generateJson: async () => ({ intent: 'smalltalk', reply: 'Hi! The dividend is 0.42 EUR.' }),
    };
    setAi(stub);
    expect(await understand('hi, what is the dividend?', [])).toEqual({
      intent: 'question',
      searchQuery: 'hi, what is the dividend?',
      overview: false,
    });
  });

  it('falls back to searching with the original words if the step fails', async () => {
    setAi({
      ...fake,
      embed: fake.embed.bind(fake),
      ocrPdfPage: fake.ocrPdfPage.bind(fake),
      generateJson: async () => {
        throw new Error('boom');
      },
    });
    expect(await understand('wat is the dividnd', [])).toEqual({
      intent: 'question',
      searchQuery: 'wat is the dividnd',
      overview: false,
    });
  });
});

describe('spelling and follow-ups', () => {
  it('searches with the cleaned-up question, and still verifies the answer', async () => {
    const { agent } = await newUser();
    await uploadAndWait(agent, 'annual-report-tables.pdf', fixture('annual-report-tables.pdf'));
    const say = await chat(agent);
    fake.rewrite = () => 'What dividend per share did the board approve?';
    const a = await say('wat dividnd per shar did the bord aprove');
    expect(a.status).toBe('ok');
    expect(a.content).toContain('0.42');
    const prompt = fake.requests.filter((r) => r.system === SYSTEM_PROMPT).at(-1)!.user;
    expect(prompt).toContain('<question>wat dividnd per shar did the bord aprove</question>');
    expect(prompt).toContain(
      '<interpreted_question>What dividend per share did the board approve?</interpreted_question>',
    );
  });

  it('gives the understand step the earlier QUESTIONS only, never answers or document text', async () => {
    const { agent } = await newUser();
    await uploadAndWait(agent, 'annual-report-tables.pdf', fixture('annual-report-tables.pdf'));
    const say = await chat(agent);
    await say('What dividend per share did the board approve?');
    await say('and when is it payable?');
    const req = fake.requests.filter((r) => r.system === UNDERSTAND_PROMPT).at(-1)!;
    expect(req.user).toContain(
      '<earlier_questions>\n1. What dividend per share did the board approve?\n</earlier_questions>',
    );
    expect(req.user).toContain('<message>and when is it payable?</message>');
    expect(req.user).not.toContain('0.42'); // the previous answer's text is not included
    expect(req.user).not.toContain('document_excerpt');
  });
});
