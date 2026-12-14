import { z } from "zod";
import { ADVISORY_SCOPES } from "@/lib/data";

// Shared by the contact form (instant feedback in the browser) and /api/contact (the check that actually counts, since
// anyone can post to the endpoint directly). Max lengths keep a single submission from producing an oversized email.
// Any valid address is accepted, including Gmail/Outlook etc. (the earlier free-mail block was lifted on request).

export const contactSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(100, "Please shorten the name"),
  email: z.string().trim().max(254, "Enter a valid email address").email("Enter a valid email address"),
  phone: z
    .string()
    .trim()
    .min(7, "Phone number is required")
    .max(30, "Enter a valid phone number")
    .regex(/^[+\d\s\-()]+$/, "Enter a valid phone number"),
  entityName: z.string().trim().min(2, "Entity name is required").max(150, "Please shorten the entity name"),
  scope: z.string().refine((v) => (ADVISORY_SCOPES as readonly string[]).includes(v), "Please select an advisory scope"),
  briefing: z
    .string()
    .trim()
    .min(10, "Please provide a brief description")
    .max(5000, "Please keep the briefing under 5,000 characters"),
  consent: z.boolean().refine((v) => v, "You must acknowledge the privacy notice"),
});

export type ContactInput = z.infer<typeof contactSchema>;
