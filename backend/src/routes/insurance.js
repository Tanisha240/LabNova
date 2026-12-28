import {Router} from 'express';
import {InsuranceEnquiry} from '../models/InsuranceEnquiry.js';
import {protect,allowRoles} from '../middleware/auth.js';
import {asyncHandler} from '../utils/asyncHandler.js';
const router=Router();
router.post('/',protect,asyncHandler(async(req,res)=>{
 const subject=String(req.body.subject||'').trim(),details=String(req.body.details||'').trim();
 if(subject.length<3||details.length<10) return res.status(400).json({success:false,message:'Subject (3+) and details (10+ characters) are required'});
 const item=await InsuranceEnquiry.create({user:req.user._id,subject,details});
 res.status(201).json({success:true,data:item});
}));
router.get('/mine',protect,asyncHandler(async(req,res)=>res.json({success:true,data:await InsuranceEnquiry.find({user:req.user._id}).sort({createdAt:-1})})));
router.get('/',protect,allowRoles('admin'),asyncHandler(async(req,res)=>res.json({success:true,data:await InsuranceEnquiry.find().populate('user','name email').sort({createdAt:-1})})));
export default router;
