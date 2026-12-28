import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  recipient:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},
  title:{type:String,required:true},message:{type:String,required:true},
  type:{type:String,default:'general'},
  read:{type:Boolean,default:false},link:String,
  dedupeKey:{type:String,unique:true,sparse:true}
},{timestamps:true});
schema.index({recipient:1,read:1,createdAt:-1});
export const Notification = mongoose.model('Notification',schema);
