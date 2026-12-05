'use strict';
const enquiry=document.querySelector('.wedding-dialog');
for(const button of document.querySelectorAll('[data-wedding-open]')) button.addEventListener('click',()=>enquiry.showModal());
enquiry.querySelector('.close').addEventListener('click',()=>enquiry.close());
const previewForm=document.querySelector('#wedding-preview-form');
previewForm.addEventListener('submit',event=>{event.preventDefault();previewForm.querySelector('[role=status]').textContent='Preview complete. No enquiry was sent or saved.'});
enquiry.addEventListener('close',()=>{previewForm.reset();previewForm.querySelector('[role=status]').textContent=''});
