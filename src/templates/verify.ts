import { z } from "zod";

import type { Template } from "./template";

export const verifyVariablesSchema = z.object({
    name: z.string().trim().min(1),
    otp: z.string().trim().min(1),
});

export const verifyTemplate: Template = {
    subject: "Verify your account",

    html: `
        <h2>Verify your account</h2>
        <p>Hello {{name}},</p>
        <p>Your verification code is:</p>
        <h1>{{otp}}</h1>
        <p>Please do not share this code with anyone.</p>
    `,

    text: `
        Hello {{name}},

        Your verification code is: {{otp}}

        Please do not share this code with anyone.
    `,

    variablesSchema: verifyVariablesSchema,
};
