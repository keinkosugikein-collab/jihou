// 端末の時計（Date.now）。開発中（npm run dev）だけ、URLに ?skew=5000 を付けると端末の時計が5秒進んでいるふりをする。
// 補正が正しく効くかを、PCの時計を変えずに確かめるため。本番のビルドではこの仕組みは消える。
const skew = import.meta.env.DEV ? Number(new URLSearchParams(location.search).get('skew')) || 0 : 0;

export const wallNow = () => Date.now() + skew;
