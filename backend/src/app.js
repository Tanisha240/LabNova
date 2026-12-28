import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import {connectDB} from './config/db.js';
import authRoutes from './routes/auth.js';
import labRoutes from './routes/labs.js';
import computerRoutes from './routes/computers.js';
import bookingRoutes from './routes/bookings.js';
import maintenanceRoutes from './routes/maintenance.js';
import notificationRoutes from './routes/notifications.js';
import paymentRoutes from './routes/payments.js';
import reviewRoutes from './routes/reviews.js';
import insuranceRoutes from './routes/insurance.js';
import aiRoutes from './routes/ai.js';
import adminRoutes from './routes/admin.js';
import analyticsRoutes from './routes/analytics.js';
import chatbotRoutes from './routes/chatbot.js';
import ownerRoutes from './routes/owner.js';
import invoiceRoutes from './routes/invoices.js';
import financeRoutes from './routes/finance.js';
import reportRoutes from './routes/reports.js';
import opsRoutes from './routes/ops.js';
import {notFound,errorHandler} from './middleware/errors.js';

const app=express();
app.set('trust proxy',1);
app.use(helmet());
const allowedOrigins=(process.env.CLIENT_ORIGIN||'http://localhost:5173').split(',').map(origin=>origin.trim()).filter(Boolean);
const isSameOrigin=(req)=>{
  if(!req.headers.origin||!req.headers.host) return false;
  try { return new URL(req.headers.origin).host===req.headers.host; } catch { return false; }
};
// On Vercel the browser calls /api on the same domain (public rewrite), so same-origin requests are allowed
// in production too; CLIENT_ORIGIN can add any separate custom front-end origin.
app.use(cors((req,callback)=>{
  const origin=req.headers.origin;
  const allow=!origin||process.env.NODE_ENV!=='production'||isSameOrigin(req)||allowedOrigins.includes(origin);
  callback(null,{origin:allow});
}));
app.use(express.json({limit:'1mb',verify:(req,res,buf)=>{req.rawBody=buf;}}));
app.use(morgan('dev'));
app.use('/api',rateLimit({windowMs:15*60*1000,max:300,standardHeaders:true,legacyHeaders:false}));
app.get('/api/health',(req,res)=>res.json({success:true,service:'LabNova API',status:'healthy'}));
// Connect lazily per request so serverless (Vercel) functions reuse one cached connection per instance.
app.use('/api',async(req,res,next)=>{ try { await connectDB(); next(); } catch(err) { next(err); } });
app.use('/api/auth',authRoutes);
app.use('/api/labs',labRoutes);
app.use('/api/computers',computerRoutes);
app.use('/api/bookings',bookingRoutes);
app.use('/api/maintenance',maintenanceRoutes);
app.use('/api/notifications',notificationRoutes);
app.use('/api/payments',paymentRoutes);
app.use('/api/reviews',reviewRoutes);
app.use('/api/insurance',insuranceRoutes);
app.use('/api/ai',aiRoutes);
app.use('/api/admin',adminRoutes);
app.use('/api/owner',ownerRoutes);
app.use('/api/analytics',analyticsRoutes);
app.use('/api/chatbot',chatbotRoutes);
app.use('/api/invoices',invoiceRoutes);
app.use('/api/finance',financeRoutes);
app.use('/api/reports',reportRoutes);
app.use('/api/ops',opsRoutes);
app.use(notFound); app.use(errorHandler);

export default app;
