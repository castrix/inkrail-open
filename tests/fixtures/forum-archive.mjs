// Private self-contained thread for the browser/worker integration test.
import {randomUUID, createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'

const files=new Map()
const previews=new Map()
function item(kind,file,id,label,type) {
  const token=randomUUID()
  const fileId=createHash('sha256').update(id).digest('hex')
  files.set(token,{kind,type,file})
  return {kind,token,fileId,label}
}
const title='A weekend on the coast'
const path='/threads/coast.17/'
const target={id:'17',path,title,forum:'Photo journals'}
const video=item('video','film.mp4','film','Early morning','video/mp4')
const large=item('video','large.mp4','large','Range fixture','video/mp4')
const pictures=[0,1,2].map(n=>item('image',n+'.png','coast-'+n,'Coast '+(n+1)))
const audio=item('audio','audio.mp3','audio','Small waves','audio/mpeg')
const slow=item('audio','audio.mp3','separate-recording','Morning call','audio/mpeg')
const zip=item('archive','gallery.zip','album','Walks.zip','application/octet-stream')
const bundle={kind:'share',token:randomUUID(),service:'Filester',href:'https://filester.me/d/weekend123',
  fileId:createHash('sha256').update('bundle').digest('hex')}
previews.set(bundle.token,[{...zip,label:'Weekend walks and sounds from the coast (full collection).zip'}])
const shares=['Filester','Pixeldrain','Gofile','Bunkr'].map((service,i)=>{
  const token=randomUUID()
  const fileId=createHash('sha256').update('album-'+i).digest('hex')
  const href=['https://filester.si/d/file1','https://pixeldrain.com/u/file1','https://gofile.io/d/album1','https://bunkr.pk/f/clip1'][i]
  const clip=item('video','film.mp4','clip-'+i,'Ocean '+(i+1),'video/mp4')
  previews.set(token,i===2?[clip,zip]:[clip])
  return {kind:'share',href,service,label:service,token,fileId}
})
export default {
  async metadata(){throw Error('Forum only')},
  async browser(){return {status:'CLOSED'}},
  async threads(params){
    if(params.action==='watched' || params.action==='search')return {status:'ok',rows:[{...target,unread:false,author:'Nora'}]}
    if(params.action==='thread' && params.id==='79')return {status:'ok',thread:{
      ...target,id:'79',title:'Weekend archives',path:'/threads/files.79/',page:1,pages:1,
      posts:[{id:'73',number:1,author:'Nora',parts:[bundle,...shares.slice(1),pictures[1],audio]}]
    }}
    if(params.action==='thread' && params.id==='78')return {status:'ok',thread:{
      ...target,id:'78',title:'Sounds of the morning',path:'/threads/morning.78/',page:1,pages:1,
      posts:[{id:'72',number:1,author:'Nora',parts:[slow]}]
    }}
    if(params.action==='thread' && params.id==='77')return {status:'ok',thread:{
      ...target,id:'77',path:'/threads/test.77/',page:1,pages:1,posts:[{id:'71',number:1,author:'Sample',parts:[large]}]
    }}
    if(params.action==='thread')return {status:'ok',thread:{
      ...target,page:1,pages:1,focus:params.post,posts:[
        {id:'313',number:1,author:'Nora',createdAt:1797388080,parts:[
          {kind:'text',text:'A short film from the harbor.'},{...video,poster:pictures[0].token},{kind:'element',format:'br',children:[]},
          {kind:'element',format:'span',children:shares.flatMap(share=>[{kind:'element',format:'br',children:[]},{kind:'text',text:' '},share])}
        ]},
        {id:'314',number:2,author:'Nico',createdAt:1797388160,parts:[
          {kind:'text',text:'Views from the train and a recording from the beach.'},...pictures,zip,audio
        ]}
      ]
    }}
    if(params.action==='preview')return {status:'ok',preview:previews.get(params.token)}
    if(params.action==='media') {
      const file=files.get(params.token)
      if(!file)return {status:'expired'}
      if(params.token===slow.token)await new Promise(done=>setTimeout(done,3400))
      if(file.file==='large.mp4' && params.start===0 && params.end>=256*1024)return {status:'unavailable'}
      const buffer=await readFile(new URL(file.file,import.meta.url))
      if(file.kind==='image')return {status:'ok',media:{kind:file.kind,base64:buffer.toString('base64')}}
      const {start,end}=params
      return {status:'ok',media:{kind:file.kind,type:file.type,start,total:buffer.length,base64:buffer.subarray(start,end+1).toString('base64')}}
    }
    return {status:'ok'}
  }
}
