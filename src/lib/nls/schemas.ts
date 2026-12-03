import { z } from "zod";

/**
 * Response schemas for NLS API endpoints, built from real responses
 * (see src/server/tools/__fixtures__). Each one requires only the fields
 * that identify the record and uses .passthrough() so nothing is stripped.
 */

/** GET v3/WikiPageApi/WikiPages/{name}. The GET returns WikiContent; WikiContentBase64 is only a write field. */
export const WikiPageSchema = z.object({
  WikiPageID: z.number(),
  WikiPageName: z.string(),
  WikiContent: z.string(),
  CreatedDate: z.string().nullable(),
  ModifiedDate: z.string().nullable(),
}).passthrough();

/**
 * GET v2/ReferenceDataApi/ReferenceData/. The live endpoint answers 204 No Content
 * (which fetchJson returns as null), so no field list is known: this only checks that
 * the body is a JSON object or array, or null for no content.
 */
export const ReferenceDataSchema = z.union([z.array(z.unknown()), z.record(z.unknown())]).nullable();

const ClubSummarySchema = z.object({
  ClubID: z.number(),
  ClubName: z.string(),
  ClubGuid: z.string().nullable(),
}).passthrough();

/** GET v1/ClubApi/ClubSearch/{term}: matching clubs grouped by the initial of their name. */
export const ClubSearchResultsSchema = z.array(z.object({
  Initial: z.string(),
  ClubCount: z.number(),
  Clubs: z.array(ClubSummarySchema),
}).passthrough());

/** GET v2/ClubApi/ClubFullDetail/{urlFriendlyName} and ClubFullDetailByGuid/{guid}, which return the same shape. */
export const ClubFullDetailSchema = z.object({
  ClubID: z.number(),
  ClubName: z.string(),
  ClubGuid: z.string(),
  UrlFriendlyName: z.string().nullable(),
  ClubWikiLink: z.string().nullable().optional(),
  ClubSocialLinks: z.array(z.object({}).passthrough()).nullable().optional(),
  ClubAssets: z.array(z.object({}).passthrough()).nullable().optional(),
}).passthrough();

/**
 * Validates a response against `schema` but returns the response as received, so a
 * tool's output is the API JSON unchanged. A parsed passthrough object would put the
 * schema's keys first and so reorder the JSON.
 */
export function validateOnly(schema: z.ZodTypeAny): z.ZodType<unknown> {
  return z.unknown().superRefine((value, ctx) => {
    const result = schema.safeParse(value);
    if (!result.success) for (const issue of result.error.issues) ctx.addIssue(issue);
  });
}
