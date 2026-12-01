import { z, day, money, Decimal, uuid } from "@pmt/shared";

export const nonnegativeQuantity = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/);
const text = z.string().trim().max(200);
export const supplyDetails = z
  .object({
    deliveryDate: day,
    suppliedBy: text.min(1),
    receivedBy: text.min(1),
    deliveryLocation: text.min(1),
    vehicleNumber: text.default(""),
    transporter: text.default(""),
    damaged: nonnegativeQuantity.default("0"),
    rejected: nonnegativeQuantity.default("0"),
    conditionNotes: z.string().trim().max(1000).default(""),
  })
  .refine(
    (v) =>
      new Decimal(v.damaged).plus(v.rejected).eq(0) ||
      v.conditionNotes.length > 0,
    { message: "Explain damaged or rejected goods", path: ["conditionNotes"] },
  );

export const installationDetails = z
  .object({
    visitedBy: text.min(1),
    contractor: text.default(""),
    siteVisitId: uuid.optional(),
    workHours: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .default("0"),
    amountPaid: money.default("0"),
    paidTo: text.default(""),
    paymentReference: text.default(""),
    paymentPurpose: z.string().trim().max(1000).default(""),
    pendingWork: z.string().trim().max(2000).default(""),
  })
  .refine(
    (v) =>
      new Decimal(v.amountPaid).eq(0) ||
      Boolean(v.paidTo && v.paymentReference && v.paymentPurpose),
    {
      message: "Provide payee, reference and purpose for a site payment",
      path: ["amountPaid"],
    },
  );

export function isFutureDay(value: string) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  return value > today;
}
