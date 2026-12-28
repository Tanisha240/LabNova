import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  lab:{type:mongoose.Schema.Types.ObjectId,ref:'ComputerLab',required:true,index:true},
  computerNumber:{type:String,required:true,trim:true},
  processor:String,ramGB:Number,storageGB:Number,operatingSystem:String,
  installedSoftware:[String],
  status:{type:String,enum:['available','unavailable','occupied','reserved','maintenance','offline'],default:'available',index:true},
  notes:String
},{timestamps:true});
schema.index({lab:1,computerNumber:1},{unique:true});
export const Computer = mongoose.model('Computer',schema);
