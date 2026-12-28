import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  name:{type:String,required:true,trim:true},
  institutionName:{type:String,required:true},
  owner:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},
  description:String, address:{type:String,required:true}, city:{type:String,required:true,index:true},
  state:String,pincode:String, images:[String],
  operatingHours:{open:String,close:String},
  hourlyRate:{type:Number,required:true,min:0}, dailyRate:{type:Number,min:0},
  facilities:[String], totalComputers:{type:Number,default:0,min:0},
  verificationStatus:{type:String,enum:['pending','approved','rejected'],default:'pending',index:true},
  active:{type:Boolean,default:true}
},{timestamps:true});
export const ComputerLab = mongoose.model('ComputerLab',schema);
