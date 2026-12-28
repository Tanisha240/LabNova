import {Router} from 'express';
import {ComputerLab} from '../models/ComputerLab.js';
import {Computer} from '../models/Computer.js';
import {protect} from '../middleware/auth.js';
import {asyncHandler} from '../utils/asyncHandler.js';
import {resolveAiConfig} from '../services/aiConfig.js';
import {answerProvider,groundingText,providerConfigured} from '../services/chatbotEngine.js';
const router=Router(); router.use(protect);
router.post('/chat',asyncHandler(async(req,res)=>{
 const message=String(req.body.message||'').slice(0,1000);
 if(!message.trim()) return res.status(400).json({success:false,message:'Message is required'});
 // Safe deterministic database-backed assistant fallback. Connect a provider API in a later configured step.
 const cityMatch=message.match(/\b(?:in|at)\s+([A-Za-z ]{2,40})/i);
 const filter={verificationStatus:'approved',active:true};
 if(cityMatch) filter.city=new RegExp(cityMatch[1].trim(),'i');
 const labs=await ComputerLab.find(filter).limit(5);
 const results=await Promise.all(labs.map(async lab=>({
  id:lab._id,name:lab.name,city:lab.city,hourlyRate:lab.hourlyRate,
  availableComputers:await Computer.countDocuments({lab:lab._id,status:'available'})
 })));
 // Use the LLM key configured by the admin in AI Control when available.
 const cfg=await resolveAiConfig();
 if(providerConfigured(cfg)){
  const grounding=`${groundingText([])}\n${results.length?`Matching approved labs: ${results.map(l=>`${l.name} (${l.city}, ₹${l.hourlyRate}/hour, ${l.availableComputers} computers available)`).join('; ')}`:'No matching approved labs found in the database for this query.'}`;
  const text=await answerProvider({message:message.trim(),grounding,config:cfg});
  if(text) return res.json({success:true,data:{reply:text,labs:results,mode:'ai_provider'}});
 }
 const reply=results.length
 ? `I found ${results.length} approved computer lab(s) in the matching listings. Here are database results. Please open a listing to check date-specific availability.`
 : 'I could not find a matching approved computer lab in the current database. Try another city or search term.';
 res.json({success:true,data:{reply,labs:results,mode:'database_assistant',note:'Connect an AI provider API to enable generative conversations.'}});
}));
export default router;
