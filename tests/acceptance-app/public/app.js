if (location.pathname === '/errors') throw new Error('ACCEPTANCE_PRIVATE_BROWSER_ERROR');
if (location.pathname === '/') fetch('/api/status').then(response=>response.json()).then(data=>{document.querySelector('#service-status').textContent=data.ok?'Service ready':'Unavailable';});
const form = document.querySelector('#sign-in');
if (form) form.addEventListener('submit', async event => {
  event.preventDefault();
  const response = await fetch('/auth/login', { method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':document.querySelector('meta[name=csrf-token]').content}, body:JSON.stringify({email:form.elements.email.value,password:form.elements.password.value}) });
  if (response.ok && location.pathname !== '/broken-login') location.assign('/workspace');
  else document.querySelector('#login-status').textContent=response.ok?'Intentional broken journey: staying here.':'Sign in failed';
});
if (location.pathname === '/workspace') fetch('/api/projects').then(response=>response.json()).then(projects=>{for(const project of projects){const item=document.createElement('li');item.textContent=project.name;document.querySelector('#project-list').append(item);}});
