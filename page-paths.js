import {supportedLanguages,languageEntryFile} from './locales.js?v=pair-dialog2';
export const sitePages=['about','contact','privacy','how-to-use'];
export function pageName(pathname){
 const name=pathname.split('/').pop();
 if(!name||name==='index.html'||supportedLanguages.some(([l])=>name===languageEntryFile(l)))return 'home';
 return sitePages.find(p=>name===p+'.html'||supportedLanguages.some(([l])=>name===p+'-'+l+'.html'))||null;
}
export function pageFile(page,language){
 if(!supportedLanguages.some(([l])=>l===language))throw Error('Unsupported language');
 if(page==='home')return languageEntryFile(language);
 if(!sitePages.includes(page))throw Error('Unsupported page');
 return page+(language==='zh-CN'?'':'-'+language)+'.html';
}
export function localizedPagePath(pathname,language){
 const page=pageName(pathname);
 return page?pathname.slice(0,pathname.lastIndexOf('/')+1)+pageFile(page,language):null;
}
