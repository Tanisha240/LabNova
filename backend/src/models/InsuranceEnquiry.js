import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  subject:{type:String,required:true},details:{type:String,required:true},
  status:{type:String,enum:['new','in_review','closed'],default:'new'}
},{timestamps:true});
export const InsuranceEnquiry = mongoose.model('InsuranceEnquiry',schema);
