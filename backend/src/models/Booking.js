import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},
  owner:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  lab:{type:mongoose.Schema.Types.ObjectId,ref:'ComputerLab',required:true,index:true},
  computers:[{type:mongoose.Schema.Types.ObjectId,ref:'Computer',required:true}],
  date:{type:String,required:true},
  startTime:{type:String,required:true},endTime:{type:String,required:true},
  purpose:{type:String,required:true,maxlength:500},
  quantity:{type:Number,required:true,min:1},
  amount:{type:Number,required:true,min:0},
  status:{type:String,enum:['pending','confirmed','rejected','cancelled','completed'],default:'pending',index:true},
  paymentStatus:{type:String,enum:['unpaid','paid','refunded'],default:'unpaid'},
  qrToken:{type:String,unique:true,sparse:true},
  checkedInAt:Date,
  checkedInBy:{type:mongoose.Schema.Types.ObjectId,ref:'User'},
  sessionStatus:{type:String,enum:['scheduled','active','completed'],default:'scheduled',index:true},
  sessionStartedAt:Date,
  sessionCompletedAt:Date
},{timestamps:true});
schema.index({lab:1,date:1,startTime:1,endTime:1,status:1});
schema.index({lab:1,sessionStatus:1,date:1});
schema.index({owner:1,date:1});
schema.index({user:1,date:1});
schema.index({owner:1,createdAt:-1});
export const Booking = mongoose.model('Booking',schema);
