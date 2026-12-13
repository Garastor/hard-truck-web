/**
 * Без клацання на кінцях коротких звуків (iPhone: «дзеленчання» в кінці звуку). Запис BNK/EA-XA часто закінчується
 * не на нулі: коли джерело доходить до кінця буфера, сигнал стрибає до нуля — на iOS (ресемплінг 11025/22050 →
 * 48000) це чути. Останні `TAIL_MS` мс зводимо до нуля лінійно, перші `HEAD_MS` — від нуля (атаку не чути).
 * Лише для звуків, що грають раз (не петель: у петлі хвіст за `loopEnd` не грає, а початок — частина петлі).
 */
export const TAIL_MS = 6;
export const HEAD_MS = 1;

/** Згладжує кінці на місці й повертає той самий масив. */
export function declick<T extends Float32Array<ArrayBufferLike>>(pcm: T, rate: number): T {
  const n = pcm.length;
  const tail = Math.min(Math.floor(n / 2), Math.round((rate * TAIL_MS) / 1000));
  const head = Math.min(Math.floor(n / 4), Math.round((rate * HEAD_MS) / 1000));
  for (let i = 0; i < tail; i++) pcm[n - 1 - i] *= i / tail;
  for (let i = 0; i < head; i++) pcm[i] *= i / head;
  return pcm;
}
