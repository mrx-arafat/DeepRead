import { randomUUID } from "node:crypto";

/**
 * How long an upload's own request waits for the book before answering with an id to ask with. A proxy in front of
 * DeepRead gives up on a request that stays unanswered for about two minutes, and a large book takes longer to read.
 */
export const UPLOAD_ANSWER_MS = 20_000;
/** How long a finished answer is kept for the browser to collect. */
const KEEP_MS = 10 * 60_000;

/** Books still being read after their upload's request has been answered. Kept in memory: a restart forgets them. */
export function createUploadJobs(answerMs = UPLOAD_ANSWER_MS) {
  const jobs = new Map<string, { owner: string; answer: Response | null }>();
  return {
    /** The work's own answer when it is quick; otherwise the id to ask for that answer with. */
    async run(owner: string, work: Promise<Response>, onFailure: () => Response): Promise<Response | string> {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, answerMs, null)));
      const quick = await Promise.race([work, late]).finally(() => clearTimeout(timer));
      if (quick) return quick;

      const id = randomUUID();
      const job = { owner, answer: null as Response | null };
      jobs.set(id, job);
      const keep = (answer: Response): void => {
        job.answer = answer;
        setTimeout(() => jobs.delete(id), KEEP_MS).unref();
      };
      void work.then(keep, (error: unknown) => {
        console.error("An upload failed while its book was being read:", error);
        keep(onFailure());
      });
      return id;
    },
    /** The answer once there is one, null while the book is being read, undefined for an upload not known here. */
    answer(owner: string, id: string): Response | null | undefined {
      const job = jobs.get(id);
      if (!job || job.owner !== owner) return undefined;
      return job.answer?.clone() ?? null;
    },
  };
}
