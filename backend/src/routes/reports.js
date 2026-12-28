import { Router } from 'express';
import { protect, allowRoles } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { localNow } from '../utils/time.js';
import { toCsv } from '../services/finance.js';
import {
  REPORT_TYPES, buildUserReport, buildOwnerReport, buildAdminReport, renderReportPdf
} from '../services/reportService.js';

const router = Router();
router.use(protect);
const FORMATS = ['json', 'csv', 'pdf'];

function resolveType(scope, type) {
  const allowed = REPORT_TYPES[scope];
  const chosen = type ? String(type) : allowed[0];
  if (!allowed.includes(chosen)) throw new AppError(`Invalid report type. Allowed values: ${allowed.join(', ')}`);
  return chosen;
}

function sendReport(req, res, report, scope, type) {
  const format = req.query.format ? String(req.query.format).toLowerCase() : 'json';
  if (!FORMATS.includes(format)) throw new AppError('format must be json, csv or pdf');
  const dateTag = report.filters?.effectiveTo || report.filters?.to || localNow().date;
  const filename = `LabNova-${scope}-${type}-${dateTag}`;
  if (format === 'csv') {
    const csv = '\uFEFF' + toCsv(report.columns, report.rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
    return res.send(csv);
  }
  if (format === 'pdf') {
    const pdf = renderReportPdf(report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
    res.setHeader('Content-Length', pdf.length);
    return res.send(pdf);
  }
  return res.json({ success: true, data: report });
}

router.get('/user', allowRoles('user'), asyncHandler(async (req, res) => {
  const type = resolveType('user', req.query.type);
  const report = await buildUserReport(req.user, { type, query: req.query });
  return sendReport(req, res, report, 'user', type);
}));

router.get('/owner', allowRoles('owner'), asyncHandler(async (req, res) => {
  const type = resolveType('owner', req.query.type);
  const report = await buildOwnerReport(req.user, { type, query: req.query });
  return sendReport(req, res, report, 'owner', type);
}));

router.get('/admin', allowRoles('admin'), asyncHandler(async (req, res) => {
  const type = resolveType('admin', req.query.type);
  const report = await buildAdminReport(req.user, { type, query: req.query });
  return sendReport(req, res, report, 'admin', type);
}));

export default router;
