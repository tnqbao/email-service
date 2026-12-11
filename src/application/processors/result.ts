import type { SendResult } from "../ports/provider";

export type ProcessingResult =
    | {
          readonly status: "success";
          readonly result: SendResult;
      }
    | {
          readonly status: "retry";
          readonly code: string;
          readonly reason: string;
          readonly retryAfterMs?: number;
      }
    | {
          readonly status: "failed";
          readonly code: string;
          readonly reason: string;
      };
