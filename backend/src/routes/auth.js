import {Router} from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {z} from 'zod';
import {User} from '../models/User.js';
import {protect} from '../middleware/auth.js';
import {asyncHandler} from '../utils/asyncHandler.js';
import {notifyAdmins} from '../services/notificationService.js';
const router=Router();
const registerSchema=z.object({name:z.string().min(2).max(100),email:z.string().email(),phone:z.string().optional(),password:z.string().min(8),role:z.enum(['user','owner']),institutionName:z.string().optional()});
const adminSetupSchema=z.object({name:z.string().min(2).max(100),email:z.string().email(),password:z.string().min(8),setupKey:z.string().min(1,'One-time setup key is required')});
const sha256=(value)=>crypto.createHash('sha256').update(String(value)).digest();
const setupKeyMatches=(provided,expected)=>crypto.timingSafeEqual(sha256(provided),sha256(expected));
router.post('/register',asyncHandler(async(req,res)=>{
  const data=registerSchema.parse(req.body);
  const exists=await User.findOne({email:data.email.toLowerCase()});
  if(exists) return res.status(409).json({success:false,message:'Email already registered'});
  const passwordHash=await bcrypt.hash(data.password,12);
  const user=await User.create({...data,email:data.email.toLowerCase(),passwordHash});
  await notifyAdmins({title:`New ${user.role} registration`,message:`${user.name} (${user.email}) registered as ${user.role==='owner'?'a lab owner':'a user'}.`,link:'/admin/users',type:'account'});
  res.status(201).json({success:true,data:{id:user._id,name:user.name,email:user.email,role:user.role}});
}));
router.get('/admin/status',asyncHandler(async(req,res)=>{
  const adminExists=await User.exists({role:'admin'});
  res.json({success:true,data:{adminExists:!!adminExists}});
}));
router.post('/admin/setup',asyncHandler(async(req,res)=>{
  if(await User.exists({role:'admin'})) return res.status(409).json({success:false,message:'An administrator account already exists. Please sign in instead.'});
  const expectedKey=process.env.ADMIN_SETUP_KEY;
  if(!expectedKey) return res.status(503).json({success:false,message:'Admin setup is disabled: ADMIN_SETUP_KEY is not configured on the server.'});
  const data=adminSetupSchema.parse(req.body);
  if(!setupKeyMatches(data.setupKey,expectedKey)) return res.status(403).json({success:false,message:'Invalid one-time setup key.'});
  const email=data.email.toLowerCase();
  const exists=await User.findOne({email});
  if(exists) return res.status(409).json({success:false,message:'This email is already registered as a normal account. Use a different email for the administrator account.'});
  const passwordHash=await bcrypt.hash(data.password,12);
  try{ await User.create({name:data.name,email,passwordHash,role:'admin',active:true}); }
  catch(e){ if(e.code===11000) return res.status(409).json({success:false,message:'An administrator account already exists. Please sign in instead.'}); throw e; }
  // Setup never signs in automatically: the new admin must log in on the admin sign-in screen.
  res.status(201).json({success:true,message:'Administrator account created. Please sign in.',data:{name:data.name,email,role:'admin'}});
}));
router.post('/login',asyncHandler(async(req,res)=>{
  const {email,password}=z.object({email:z.string().email(),password:z.string().min(1)}).parse(req.body);
  const user=await User.findOne({email:String(email||'').toLowerCase()}).select('+passwordHash');
  if(!user || !user.active || !(await bcrypt.compare(password||'',user.passwordHash))) return res.status(401).json({success:false,message:'Invalid email or password'});
  const token=jwt.sign({sub:user._id,role:user.role},process.env.JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN||'7d'});
  res.json({success:true,data:{token,user:{id:user._id,name:user.name,email:user.email,role:user.role}}});
}));
router.get('/me',protect,asyncHandler(async(req,res)=>res.json({success:true,data:req.user})));
router.patch('/me',protect,asyncHandler(async(req,res)=>{
  const d=z.object({name:z.string().min(2).max(100).optional(),phone:z.string().max(20).optional(),institutionName:z.string().max(120).optional()}).parse(req.body);
  Object.assign(req.user,d); await req.user.save();
  res.json({success:true,data:req.user});
}));
router.patch('/password',protect,asyncHandler(async(req,res)=>{
  const {currentPassword,newPassword}=z.object({currentPassword:z.string().min(1),newPassword:z.string().min(8)}).parse(req.body);
  const u=await User.findById(req.user._id).select('+passwordHash');
  if(!(await bcrypt.compare(currentPassword,u.passwordHash))) return res.status(401).json({success:false,message:'Current password is incorrect'});
  u.passwordHash=await bcrypt.hash(newPassword,12); await u.save();
  res.json({success:true,message:'Password updated'});
}));
export default router;
