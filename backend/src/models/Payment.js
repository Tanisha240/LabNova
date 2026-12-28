import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  booking:{type:mongoose.Schema.Types.ObjectId,ref:'Booking',required:true,index:true},
  user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},
  amount:{type:Number,required:true,min:0},
  currency:{type:String,default:'INR'},
  provider:{type:String,enum:['simulation','razorpay_test','razorpay'],default:'simulation'},
  transactionReference:{type:String,required:true,unique:true},
  providerOrderId:{type:String,index:true},
  providerPaymentId:{type:String,unique:true,sparse:true},
  providerSignatureVerified:{type:Boolean,default:false},
  verifiedVia:{type:String,enum:['test_mode','checkout','webhook','legacy']},
  failureReason:String,
  refundReference:String,
  refundedAt:Date,
  paidAt:Date,
  status:{type:String,enum:['created','succeeded','failed','refunded'],default:'created',index:true}
},{timestamps:true});
schema.index({status:1,createdAt:-1});
// Duplicate-payment guards enforced by the database: one open attempt and one completed/refunded record per booking.
schema.index({booking:1},{unique:true,partialFilterExpression:{status:'created'},name:'one_pending_payment_per_booking'});
schema.index({booking:1},{unique:true,partialFilterExpression:{status:'succeeded'},name:'one_succeeded_payment_per_booking'});
schema.index({booking:1},{unique:true,partialFilterExpression:{status:'refunded'},name:'one_refunded_payment_per_booking'});
export const Payment = mongoose.model('Payment',schema);
