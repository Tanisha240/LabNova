import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  booking:{type:mongoose.Schema.Types.ObjectId,ref:'Booking',required:true,unique:true},
  lab:{type:mongoose.Schema.Types.ObjectId,ref:'ComputerLab',required:true,index:true},
  user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  rating:{type:Number,required:true,min:1,max:5},comment:{type:String,maxlength:1000},
  status:{type:String,enum:['published','hidden'],default:'published',index:true}
},{timestamps:true});
export const Review = mongoose.model('Review',schema);
