import { z } from 'zod';

export const learningMomentFields = {
  title: z.string().trim().min(1).max(120).describe('A short title for the Mandarin usage or distinction.'),
  learnerQuote: z.string().trim().min(1).max(2000).describe('A verbatim excerpt from one learner message showing the difficulty or what they wanted to express.'),
  tutorFeedback: z.string().trim().min(1).max(2000).describe('The explanation or correction given to the learner in this exchange.'),
};

export const learningMomentSchema = z.strictObject(learningMomentFields);
export const learningMomentRequest = learningMomentSchema.extend({ id: z.uuid() });
