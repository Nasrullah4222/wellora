/*
 * @feature: Medical Report Controller
 * @description: Secure upload, listing, download and deletion of medical
 *               documents. Only professionals can upload, and only for patients they care for.
 *               A Reports row belongs to an Appointment, so an upload is attached to the
 *               given appointmentId or, when omitted, to the most recent accepted /
 *               in-progress / completed appointment with that patient.
 *               File type is verified from magic bytes (not the extension); Reports.file_path
 *               holds a random Supabase object name or a legacy local filename.
 */
import path from "node:path";
import { z } from "zod";
import { ROLES, isProfessional } from "../models/constants.js";
import { careAppointmentFor, hasCareRelationship, latestCareAppointmentId } from "../models/appointments.js";
import { deleteReport, findReportById, insertReport, listReportsForPatient, listReportsForProfessional } from "../models/reports.js";
import { ok, reportView } from "../views/index.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { readReportFile, removeReportFile, reportFileSize, storeReportFile } from "../services/reportStorage.js";

const uploadSchema = z.object({
  patientId: z.coerce.number().int().positive(),
  appointmentId: z.coerce.number().int().positive().optional(),
  title: z.string().trim().min(1).max(200),
});

const MIME_BY_EXT = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg" };

/** Detects PDF/PNG/JPEG from the first bytes; returns null for anything else. */
function sniffType(buf) {
  if (buf.subarray(0, 4).toString("latin1") === "%PDF") return { mime: "application/pdf", ext: ".pdf" };
  if (buf.length > 4 && buf[0] === 0x89 && buf.subarray(1, 4).toString("latin1") === "PNG") return { mime: "image/png", ext: ".png" };
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: ".jpg" };
  return null;
}

/** The database stores a filename; the storage service resolves it to Supabase or legacy local storage. */
async function present(report) {
  const size = await reportFileSize(report.filePath);
  return reportView(report, { mimeType: MIME_BY_EXT[path.extname(report.filePath)] ?? "application/octet-stream", fileSize: size });
}

/*
 * @feature: List Reports
 * @description: GET /reports — own reports for patients; reports of cared-for
 *               patients for professionals.
 */
export const list = asyncHandler(async (req, res) => {
  const reports = isProfessional(req.user.role) ? await listReportsForProfessional(req.user.id) : await listReportsForPatient(req.user.id);
  return ok(res, await Promise.all(reports.map(present)));
});

/*
 * @feature: Upload Report
 * @description: POST /reports (multipart: patientId, title, file, optional appointmentId).
 *               Enforces size limit (multer), care relationship and a PDF/PNG/JPEG allow-list.
 */
export const upload = asyncHandler(async (req, res) => {
  const form = uploadSchema.safeParse(req.body ?? {});
  if (!form.success) throw new ApiError(400, "patient and report title are required");
  if (!req.file) throw new ApiError(400, "please attach a file");

  const { patientId, title } = form.data;
  let appointmentId;
  if (form.data.appointmentId) {
    const appt = await careAppointmentFor(req.user.id, form.data.appointmentId);
    if (!appt || appt.patientId !== patientId) throw new ApiError(403, "you can only upload reports for patients you care for");
    appointmentId = appt.id;
  } else {
    appointmentId = await latestCareAppointmentId(req.user.id, patientId);
    if (!appointmentId) throw new ApiError(403, "you can only upload reports for patients you care for");
  }

  const type = sniffType(req.file.buffer);
  if (!type) throw new ApiError(415, "only PDF, PNG and JPEG files are allowed");

  const storedName = await storeReportFile(req.file.buffer, type.ext, type.mime);
  let reportId;
  try {
    reportId = await insertReport({
      appointmentId,
      title,
      fileName: path.basename(req.file.originalname).slice(0, 255),
      filePath: storedName,
    });
  } catch (error) {
    await removeReportFile(storedName).catch((cleanupError) => {
      console.error("report file cleanup failed:", cleanupError.message);
    });
    throw error;
  }
  return ok(res, await present(await findReportById(reportId)), 201);
});

/*
 * @feature: Download Report
 * @description: GET /reports/:id/download streams the file after verifying the
 *               caller is the patient or a professional who cares for them.
 */
export const download = asyncHandler(async (req, res) => {
  const report = await findReportById(Number(req.params.id));
  if (!report) throw new ApiError(404, "report not found");

  const allowed = req.user.role === ROLES.PATIENT ? report.patient.id === req.user.id : isProfessional(req.user.role) && (await hasCareRelationship(req.user.id, report.patient.id));
  if (!allowed) throw new ApiError(404, "report not found");

  const buffer = await readReportFile(report.filePath);
  res.type(MIME_BY_EXT[path.extname(report.filePath)] ?? "application/octet-stream");
  res.attachment(report.fileName).send(buffer);
});

/*
 * @feature: Delete Report
 * @description: DELETE /reports/:id — doctors may delete reports of patients
 *               they care for. The database row and stored file are removed.
 */
export const remove = asyncHandler(async (req, res) => {
  if (req.user.role !== ROLES.DOCTOR) throw new ApiError(403, "only doctors can delete reports");

  const report = await findReportById(Number(req.params.id));
  if (!report) throw new ApiError(404, "report not found");
  if (!(await hasCareRelationship(req.user.id, report.patient.id))) throw new ApiError(404, "report not found");

  const filePath = await deleteReport(report.id);
  if (filePath === null) throw new ApiError(404, "report not found");
  await removeReportFile(filePath);

  return ok(res, { deleted: true });
});
