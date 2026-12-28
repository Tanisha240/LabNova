import mongoose from 'mongoose';
const userSchema = new mongoose.Schema({
  name:{type:String,required:true,trim:true,maxlength:100},
  email:{type:String,required:true,unique:true,lowercase:true,trim:true},
  phone:{type:String,trim:true},
  passwordHash:{type:String,required:true,select:false},
  role:{type:String,enum:['admin','user','owner'],default:'user'},
  institutionName:{type:String,trim:true},
  active:{type:Boolean,default:true}
},{timestamps:true});
export const User = mongoose.model('User',userSchema);
