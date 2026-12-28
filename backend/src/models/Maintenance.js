import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  lab:{type:mongoose.Schema.Types.ObjectId,ref:'ComputerLab',required:true},
  computer:{type:mongoose.Schema.Types.ObjectId,ref:'Computer',required:true},
  owner:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  issue:{type:String,required:true},repairCost:{type:Number,min:0,default:0},
  technician:String,status:{type:String,enum:['open','in_progress','completed'],default:'open'},
  maintenanceDate:{type:Date,default:Date.now},notes:String,
  scheduledAt:Date,completedAt:Date
},{timestamps:true});
schema.index({owner:1,createdAt:-1});
schema.index({computer:1,createdAt:-1});
export const Maintenance = mongoose.model('Maintenance',schema);
