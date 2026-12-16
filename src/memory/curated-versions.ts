export const CURATED_VERSION_LIMIT=5;
export interface CuratedVersionLabel{readonly number:number;readonly supersededAt:string;}
export interface CuratedVersion extends CuratedVersionLabel{readonly title:string;readonly kind:string;readonly content:string;}
export interface CuratedVersionRead{
 listCuratedVersions?(projectId:string,id:string):readonly CuratedVersionLabel[]|undefined;
 readCuratedVersion?(projectId:string,id:string,number:number):CuratedVersion|undefined;
}
