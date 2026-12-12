// 领取vip（看广告领 1 天）需要登录
// 上游接口：POST /youth/v1/ad/play_report（上报一次广告播放）
// 风控校验的是「广告播放记录是否真实」，因此播放时长/广告 ID 做成可调，
// 便于诊断脚本做对照实验（默认值与官方客户端一致：30 秒）。
module.exports = (params, useAxios) => {
  const time = Date.now();
  // adStart：上报的播放时长（毫秒），默认 30000
  const playMs = Number(params?.adStart) > 0 ? Number(params.adStart) : 30000;
  const dataMap = {
    // adId：广告位 ID，默认沿用项目内已有值
    ad_id: Number(params?.adId) > 0 ? Number(params.adId) : 12307537187,
    play_end: time,
    play_start: time - playMs,
  };

  return useAxios({
    url: '/youth/v1/ad/play_report',
    encryptType: 'android',
    method: 'post',
    data: dataMap,
    cookie: params?.cookie,
  });
};
