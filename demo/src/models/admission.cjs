class ModelAdmission {
  constructor(config) {this.config=config;this.active=new Map();this.queue=[];this.closed=false;}
  error() {return Object.assign(new Error('写作请求较多，请稍后继续。'),{status:429,code:'DEMO_MODEL_BUSY'});}
  count() {return [...this.active.values()].reduce((a,b)=>a+b,0);}
  busy(id) {return (this.active.get(id)||0)>0 || this.queue.some(item=>item.id===id);}
  acquire(id,signal) {
    if(this.closed||signal?.aborted)return Promise.reject(this.error());
    if(this.count()<this.config.maxModelConcurrency&&!this.active.get(id))return Promise.resolve(this.take(id));
    if(this.queue.length>=(this.config.maxModelQueue||0))return Promise.reject(this.error());
    return new Promise((resolve,reject)=>{
      const item={id,resolve,reject,signal};
      item.cancel=()=>{const at=this.queue.indexOf(item);if(at>=0)this.queue.splice(at,1);clearTimeout(item.timer);signal?.removeEventListener('abort',item.cancel);reject(this.error());};
      item.timer=setTimeout(item.cancel,this.config.modelTimeoutMs);
      signal?.addEventListener('abort',item.cancel,{once:true});this.queue.push(item);
    });
  }
  take(id) {
    this.active.set(id,1);let released=false;
    return ()=>{if(released)return;released=true;this.active.delete(id);this.drain();};
  }
  drain() {
    while(!this.closed&&this.count()<this.config.maxModelConcurrency) {
      const at=this.queue.findIndex(item=>!this.active.has(item.id));if(at<0)return;
      const [item]=this.queue.splice(at,1);clearTimeout(item.timer);item.signal?.removeEventListener('abort',item.cancel);
      item.resolve(this.take(item.id));
    }
  }
  close() {this.closed=true;for(const item of [...this.queue])item.cancel();}
}
module.exports={ModelAdmission};
