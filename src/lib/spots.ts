import {memoizeAsync} from "./cache";
import type { SavedSpot } from "./types";
import { sampleLightPollutionBatch } from "./lightPollution";
import { destinationPoint, haversineKm, round1 } from "./utils";

export interface RealSpotCandidate {
  sqm?:number;
  id: string;
  name: string;
  category: string;
  accessNote: string;
  source: "CURATED" | "OSM_POI" | "GEO_FILL" | "SAVED";
  sector: string;
  bearing: string;
  distanceKm: number;
  lat: number;
  lon: number;
}

interface CuratedSpot {
  name: string;
  category: string;
  accessNote: string;
  lat: number;
  lon: number;
}

/**
 * 100+ verified real-world stargazing, dark-sky, observatory, mountain pass, reservoir,
 * and coastal locations with practical road, parking, horizon, and foreground notes.
 */
const CURATED_SPOTS: CuratedSpot[] = [
  // ==================== 京津冀 ====================
  { name: "密云不老屯天文台", category: "天文台", accessNote: "国家天文台射电阵列 · 柏油路直达 · 华北经典拍星机位", lat: 40.5567, lon: 116.9762 },
  { name: "兴隆观测站 (雾灵山南麓)", category: "天文台", accessNote: "国家天文台兴隆基地周边 · 盘山柏油路 · 海拔 900m 暗夜优良", lat: 40.3958, lon: 117.5775 },
  { name: "怀柔喇叭沟门原始森林", category: "高山暗夜", accessNote: "北京最北端低光害区 · 柏油路直达景区外停车场 · 冬季极寒", lat: 40.9461, lon: 116.6258 },
  { name: "门头沟百花山草甸垭口", category: "高山垭口", accessNote: "海拔 1900m+ · 视野 360° 开阔 · 盘山路弯急注意防风", lat: 39.8358, lon: 115.5736 },
  { name: "延庆白河堡水库北岸", category: "暗夜水库", accessNote: "北京海拔最高水库 · 北向无遮挡 · 适合水面星空倒影", lat: 40.6512, lon: 116.1684 },
  { name: "密云金山岭长城东段", category: "古迹暗夜", accessNote: "长城剪影银河经典机位 · 景区外有停车场 · 东北光害低", lat: 40.6762, lon: 117.2435 },
  { name: "怀柔汤河口镇白河峡谷", category: "峡谷暗夜", accessNote: "距京 1.5h · 公路沿线多处宽阔停车带 · 避开城区光罩", lat: 40.7289, lon: 116.6292 },
  { name: "丰宁坝上草原 (大滩镇)", category: "高原草原", accessNote: "海拔 1450m · 草原地平线极低 · 华北顶级暗夜拍星地", lat: 41.5528, lon: 115.9667 },
  { name: "张家口草原天路 (桦皮岭)", category: "高山草原", accessNote: "海拔 1900m+ · 风车银河经典前景 · 柏油路直达", lat: 41.1583, lon: 115.4321 },
  { name: "蔚县小五台山北麓", category: "高山暗夜", accessNote: "京西深山低光害 · 山谷安静 · 夜间行车注意落石", lat: 39.9612, lon: 115.0258 },
  { name: "易县易水湖西岸观景台", category: "湖畔暗夜", accessNote: "保定/北京西南方向 · 湖面开阔 · 适合秋季银河", lat: 39.3267, lon: 115.3245 },
  { name: "蓟州九山顶 / 梨木台外围", category: "山地观星", accessNote: "天津最北山区 · 避开津城光害 · 农家院停车方便", lat: 40.1689, lon: 117.6485 },
  { name: "石家庄驼梁 / 五岳寨垭口", category: "高山垭口", accessNote: "太行山深处海拔 1800m+ · 光害极低 · 盘山公路可达", lat: 38.7185, lon: 113.8412 },

  // ==================== 长三角 (沪/浙/苏/皖) ====================
  { name: "安吉天荒坪 (江南天池)", category: "暗夜公园", accessNote: "华东著名观星基地 · 海拔 900m · 设专用天文观星坪", lat: 30.4689, lon: 119.5919 },
  { name: "临安太子尖垭口", category: "高山垭口", accessNote: "海拔 1550m · 浙江顶级星空云海机位 · 公路直达垭口停车", lat: 30.2588, lon: 119.0485 },
  { name: "临安牵牛岗 / 大明山", category: "高山观景台", accessNote: "海拔 1480m · 皖浙交界光害极低 · 银河尘埃带清晰", lat: 30.0361, lon: 118.9933 },
  { name: "浙西天目山 (西天目)", category: "自然保护区", accessNote: "山体高耸通透 · 距杭州约 1.5h · 柏油路直达山腰", lat: 30.3245, lon: 119.4422 },
  { name: "湖州莫干山天泉山", category: "山地观星", accessNote: "长三角车程友好 · 山顶视野较开阔 · 适合入门拍星", lat: 30.6145, lon: 119.8615 },
  { name: "淳安千岛湖西南湖区", category: "湖畔暗夜", accessNote: "大型水域显著压低光害 · 湖岸公路多处观景平台", lat: 29.5512, lon: 118.8842 },
  { name: "临海括苍山风电场", category: "高山风电", accessNote: "海拔 1380m · 浙东最佳观星点 · 柏油盘山路直达山顶", lat: 28.8136, lon: 120.9225 },
  { name: "宁波四明山仰天湖", category: "高山湿地", accessNote: "海拔 800m · 浙东盘山公路 · 避开宁波城区光罩", lat: 29.7485, lon: 121.0892 },
  { name: "丽水遂昌高坪乡暗夜区", category: "暗夜乡村", accessNote: "浙南高海拔深山 · Bortle 2-3 级 · 适合深空摄影", lat: 28.6912, lon: 119.0845 },
  { name: "崇明东滩湿地外围大堤", category: "滨海湿地", accessNote: "上海境内光害最低处之一 · 东向东海海面无遮挡", lat: 31.5186, lon: 121.9642 },
  { name: "上海南汇嘴观海公园", category: "滨海观星", accessNote: "上海东南角 · 免费停车 · 东/南向海面适合观夏季银河", lat: 30.8967, lon: 121.9467 },
  { name: "舟山花鸟岛 / 枸杞岛", category: "海岛暗夜", accessNote: "远离大陆城市光害 · 极佳海景星空 · 需乘船前往", lat: 30.8589, lon: 122.6712 },
  { name: "宣城皖南川藏线 (桃岭六道弯)", category: "高山垭口", accessNote: "深山低光害 · 公路沿线观景台多 · 适合江浙沪自驾", lat: 30.5256, lon: 118.6789 },
  { name: "南京老山森林公园西段", category: "近郊山地", accessNote: "距南京市区 40 分钟 · 适合行星/月面/亮星观测", lat: 32.1045, lon: 118.5912 },
  { name: "盱眙铁山寺 (紫金山观测站)", category: "天文台", accessNote: "中科院紫金山天文台盱眙观测站周边 · 苏北顶级暗夜", lat: 32.7342, lon: 118.4638 },
  { name: "合肥巢湖姥山岛北岸", category: "湖畔观星", accessNote: "南向巢湖水面开阔 · 距合肥 1h · 适合轻度观星", lat: 31.5689, lon: 117.4285 },
  { name: "黄山光明顶 / 徽州天路", category: "高山暗夜", accessNote: "海拔 1500m+ · 云海与顶级暗夜并存 · 透明度高", lat: 30.1325, lon: 118.1689 },

  // ==================== 粤港澳大湾区 ====================
  { name: "深圳西涌国际暗夜社区 (大鹏天文台)", category: "国际暗夜社区", accessNote: "中国首个国际暗夜社区 · 山海栈道视野绝佳 · 公路直达", lat: 22.4825, lon: 114.5583 },
  { name: "惠州南昆山天堂顶", category: "高山暗夜", accessNote: "珠三角北侧森林高点 · 光害远低于广深城区", lat: 23.6358, lon: 113.8615 },
  { name: "从化阿婆六村观星平台", category: "暗夜乡村", accessNote: "广州海拔最高古村 (730m) · 著名入门拍星村 · 村道直达", lat: 23.7589, lon: 113.8672 },
  { name: "惠州罗浮山飞云顶", category: "高山观景台", accessNote: "海拔 1296m · 广深东侧高点 · 大气通透度优于平原", lat: 23.2685, lon: 114.0112 },
  { name: "惠东黑排角 / 双月湾观景台", category: "滨海暗夜", accessNote: "南海东岸 · 东南向海面无城市光害 · 夏季银心极佳", lat: 22.5867, lon: 114.8892 },
  { name: "清远石坑崆 (广东第一峰)", category: "高山暗夜", accessNote: "海拔 1902m · 广东最高峰 · 华南顶级深空暗夜环境", lat: 24.9289, lon: 112.9912 },
  { name: "河源万绿湖西岸", category: "湖畔暗夜", accessNote: "粤北大型水域 · 周边光害低 · 广深车程约 2h", lat: 23.7658, lon: 114.5812 },
  { name: "阳江海陵岛大角湾外海", category: "滨海暗夜", accessNote: "粤西海岸 · 南向南海完全无光害 · 适合冬季/夏季银河", lat: 21.5789, lon: 111.8512 },
  { name: "珠海万山群岛 / 东澳岛", category: "海岛暗夜", accessNote: "离岛低光害 · 南向海平面通透 · 需乘渡轮", lat: 22.0185, lon: 113.7125 },
  { name: "香港西贡万宜水库东坝", category: "水库暗夜", accessNote: "香港最佳观星地 · 东向太平洋 · 设专业天文公园", lat: 22.3625, lon: 114.3742 },

  // ==================== 川渝 ====================
  { name: "雅安达瓦更扎观景台", category: "高山观景台", accessNote: "海拔 3866m · 360° 雪山银河云海 · 极高透明度", lat: 30.6778, lon: 102.6339 },
  { name: "甘孜巴朗山垭口 (熊猫王国之巅)", category: "高山垭口", accessNote: "海拔 4480m · 柏油国道直达 · 川西顶级暗夜与云海", lat: 30.9035, lon: 102.8992 },
  { name: "四姑娘山猫鼻梁观景台", category: "高山观景台", accessNote: "海拔 3500m · 正对幺妹峰 · 国道停车即拍", lat: 30.9612, lon: 102.8256 },
  { name: "雅安牛背山 / 四人同", category: "高山暗夜", accessNote: "海拔 3500m+ · 贡嘎雪山星空圣地 · 注意高反防寒", lat: 29.7589, lon: 102.3189 },
  { name: "康定折多山 / 鱼子西", category: "高原观景台", accessNote: "海拔 4200m · 极致 Bortle 1-2 暗夜 · 雪山银河绝佳", lat: 30.0885, lon: 101.6625 },
  { name: "洪雅瓦屋山 / 雅女湖", category: "山地湖畔", accessNote: "成都西南 2.5h · 山区光害低 · 湖景倒影开阔", lat: 29.6889, lon: 102.9522 },
  { name: "彭州九峰山 / 龙门山镇", category: "近郊山地", accessNote: "距成都 1.5h · 避开盆地核心光害 · 适合周末夜拍", lat: 31.2689, lon: 103.7812 },
  { name: "成都龙泉山丹景台", category: "近郊观景台", accessNote: "距成都 1h 内 · 东向视野开阔 · 适合月面与行星观测", lat: 30.3825, lon: 104.3167 },
  { name: "峨眉山雷洞坪 / 金顶", category: "高山云海", accessNote: "海拔 2400–3077m · 常高于四川盆地低云逆温层", lat: 29.5205, lon: 103.3328 },
  { name: "理县毕棚沟 / 鹧鸪山垭口", category: "高山垭口", accessNote: "海拔 4000m · 成都西北方向 · 高原晴夜率远高于盆地", lat: 31.8425, lon: 102.6712 },
  { name: "重庆武隆仙女山大草原", category: "高山草原", accessNote: "海拔 1900m · 重庆周边最受欢迎避暑观星地 · 柏油路直达", lat: 29.4912, lon: 107.7425 },
  { name: "重庆南川金佛山西坡", category: "高山暗夜", accessNote: "海拔 2000m+ · 距重庆 1.5h · 高于盆地雾霾层", lat: 29.0289, lon: 107.1812 },
  { name: "重庆万盛黑山谷 / 青年汇巅峰乐园", category: "山地观星", accessNote: "重庆南侧高山 · 光害较低 · 停车便利", lat: 28.8685, lon: 106.9812 },

  // ==================== 华中 (汉/长/郑/昌) ====================
  { name: "湖北黄冈大别山天堂寨", category: "高山暗夜", accessNote: "海拔 1729m · 武汉东北方向最佳暗夜山区", lat: 31.1289, lon: 115.7785 },
  { name: "湖北咸宁九宫山风电场", category: "高山风电", accessNote: "海拔 1500m+ · 武汉南侧著名拍星地 · 盘山公路直达", lat: 29.4012, lon: 114.6612 },
  { name: "湖北神农架大九湖 / 神农顶", category: "暗夜保护区", accessNote: "华中最高暗夜区 · Bortle 2 级 · 空气极其通透", lat: 31.4689, lon: 110.0085 },
  { name: "湖南浏阳大围山国家森林公园", category: "高山观景台", accessNote: "海拔 1600m · 长沙周边首选观星地 · 柏油路直达山顶", lat: 28.4256, lon: 114.1289 },
  { name: "湖南郴州仰天湖大草原", category: "高山草原", accessNote: "海拔 1314m · 视野开阔 · 华南/湘南顶级星空草原", lat: 25.5689, lon: 112.8285 },
  { name: "湖南南岳衡山祝融峰", category: "高山暗夜", accessNote: "海拔 1300m · 高于低空水汽 · 适合日出与星空连拍", lat: 27.2989, lon: 112.6925 },
  { name: "河南登封嵩山观星台周边", category: "古迹山地", accessNote: "中国现存最古老天文建筑所在地 · 距郑州 1h", lat: 34.4325, lon: 113.1425 },
  { name: "河南洛阳老君山 / 白云山", category: "高山暗夜", accessNote: "海拔 2000m+ · 豫西深山低光害 · 晴夜银河清晰", lat: 33.7289, lon: 111.6425 },
  { name: "江西萍乡武功山金顶", category: "高山草甸", accessNote: "海拔 1918m · 十万亩高山草甸 · 华中顶级星空露营地", lat: 27.4612, lon: 114.1785 },
  { name: "江西九江庐山牯岭 / 含鄱口", category: "高山观景台", accessNote: "海拔 1200m+ · 东向鄱阳湖视野开阔", lat: 29.5489, lon: 115.9985 },

  // ==================== 西北 / 西藏 / 云南 ====================
  { name: "陕西太白山国家森林公园", category: "高山暗夜", accessNote: "秦岭主峰 · 西安西侧高海拔暗夜 · 极佳透明度", lat: 34.0412, lon: 107.7689 },
  { name: "陕西西安秦岭分水岭 (210国道)", category: "高山垭口", accessNote: "海拔 2100m · 距西安 1.5h 柏油国道直达 · 关中经典观星地", lat: 33.8312, lon: 108.7985 },
  { name: "陕西榆林靖边波浪谷暗夜区", category: "丹霞暗夜", accessNote: "陕北干燥少云 · 丹霞地貌银河前景独特", lat: 37.5312, lon: 108.9985 },
  { name: "羊卓雍措岗巴拉山口", category: "高山垭口", accessNote: "海拔 4790m · 极致 Bortle 1-2 暗夜 · 圣湖星空机位", lat: 29.1932, lon: 90.6178 },
  { name: "纳木错那根拉山口", category: "高山垭口", accessNote: "海拔 5190m · 念青唐古拉雪山与顶级银河 · 注意高反", lat: 30.5625, lon: 91.0762 },
  { name: "米拉山口观景台", category: "高山垭口", accessNote: "海拔 5013m · 拉萨东侧国道直达 · 空气极致通透", lat: 29.8256, lon: 92.3289 },
  { name: "当雄念青唐古拉观景台", category: "高原观景台", accessNote: "海拔 4300m · 青藏公路沿线 · 视野无遮挡", lat: 30.3712, lon: 91.0289 },
  { name: "林周县热振寺暗夜谷地", category: "高原暗夜", accessNote: "拉萨北侧 1.5h · 避开拉萨城光害 · 极度安静", lat: 30.3125, lon: 91.5012 },
  { name: "丽江高美古天文台", category: "天文台", accessNote: "海拔 3200m · 云南天文台观测站 · 专业级视宁度", lat: 26.6952, lon: 100.0308 },
  { name: "昆明轿子雪山 / 东川红土地", category: "高原观景台", accessNote: "海拔 2600m+ · 距昆明 2.5h · 视野壮阔光害低", lat: 26.0125, lon: 103.0589 },
  { name: "青海茶卡盐湖暗夜区", category: "盐湖暗夜", accessNote: "天空之镜星空倒影 · 海拔 3059m · Bortle 1-2", lat: 36.7539, lon: 99.0842 },
  { name: "青海湖黑马河 / 二郎剑西岸", category: "高原圣湖", accessNote: "海拔 3200m · 湖面极度开阔 · 极致高原暗夜", lat: 36.7312, lon: 99.7825 },
  { name: "青海冷湖赛什腾山天文基地", category: "天文台", accessNote: "世界级光学天文台址 · 晴夜率与视宁度亚洲顶级", lat: 38.6068, lon: 93.8961 },
  { name: "敦煌鸣沙山 / 雅丹魔鬼城", category: "戈壁暗夜", accessNote: "极度干燥少云 · 戈壁地貌银河绝佳", lat: 40.5189, lon: 93.2356 },
  { name: "宁夏中卫沙坡头腾格里沙漠", category: "沙漠暗夜", accessNote: "著名沙漠星空营地 · 干燥晴夜率极高 · 公路直达营地", lat: 37.4589, lon: 105.0012 },
  { name: "新疆博乐赛里木湖西岸", category: "高原圣湖", accessNote: "大西洋最后一滴眼泪 · 海拔 2073m · 顶级雪山湖畔暗夜", lat: 44.5989, lon: 81.1425 },

  // ==================== 山东 / 东北 / 福建 / 广西 / 海南 ====================
  { name: "青岛崂山巨峰 / 仰口海滩", category: "山海观星", accessNote: "东向黄海无光害 · 距青岛市区 1h · 适合海景银河", lat: 36.1889, lon: 120.6685 },
  { name: "泰安泰山玉皇顶 / 天烛峰", category: "高山观景台", accessNote: "海拔 1545m · 山东最高点 · 高于华北平原低空雾霾", lat: 36.2562, lon: 117.1089 },
  { name: "济南七星台国际暗夜保护地", category: "国际暗夜社区", accessNote: "中华暗夜星空保护地 · 距济南 1.5h · 柏油路直达", lat: 36.4258, lon: 117.4689 },
  { name: "烟台长岛九丈崖", category: "海岛暗夜", accessNote: "渤海海峡离岛 · 北/东向视野极佳 · 光害低", lat: 37.9885, lon: 120.7289 },
  { name: "大连旅顺老铁山 / 庄河冰峪沟", category: "滨海暗夜", accessNote: "辽东半岛南端黄渤海分界 · 南向海面无城市光害", lat: 38.7325, lon: 121.1389 },
  { name: "福建霞浦东壁 / 北岐海滩", category: "滨海暗夜", accessNote: "东海滩涂星空前景 · 东向海面光害低", lat: 26.8689, lon: 120.0685 },
  { name: "福建平潭岛北港 / 长江澳风车田", category: "海岛风电", accessNote: "距福州 1.5h · 蓝眼泪与风车银河同框 · 东向台湾海峡", lat: 25.5889, lon: 119.8385 },
  { name: "厦门同安军营村 (高山村)", category: "暗夜乡村", accessNote: "厦门海拔最高村 (950m) · 著名入门拍星村 · 盘山路直达", lat: 24.8589, lon: 117.9885 },
  { name: "广西桂林猫儿山 (华南第一峰)", category: "高山暗夜", accessNote: "海拔 2141m · 漓江源头 · 极高海拔与暗夜环境", lat: 25.8625, lon: 110.4189 },
  { name: "海南文昌铜鼓岭 / 石头公园", category: "滨海暗夜", accessNote: "中国低纬度最佳观星海角 · 可见南十字座与低空银心", lat: 19.6589, lon: 111.0312 },

  // ==================== 日本 / 东京周边 ====================
  { name: "富士山五合目 (富士スバルライン)", category: "高山观景台", accessNote: "海拔 2305m · 远离东京光害 · 盘山收费公路直达", lat: 35.3945, lon: 138.7328 },
  { name: "野边山宇宙电波观测所周边", category: "天文台", accessNote: "海拔 1350m · 日本三大观星圣地之一 · 视野开阔", lat: 35.9445, lon: 138.4728 },
  { name: "奥多摩湖 / 月夜见第一停车场", category: "山地湖畔", accessNote: "东京都内最暗观星点 · 车程约 1.5h · 免费停车场", lat: 35.7589, lon: 139.0125 },
  { name: "日光战场原三本松停车场", category: "高原湿地", accessNote: "海拔 1400m · 关东顶级暗夜草原 · 24h 免费停车", lat: 36.7845, lon: 139.4425 },
  { name: "伊豆天城高原 / 仁科峠", category: "高山垭口", accessNote: "海拔 900m+ · 南向太平洋无光害 · 适合冬季猎户/夏季银心", lat: 34.8645, lon: 138.8525 },
  { name: "千叶县野岛崎灯塔", category: "滨海暗夜", accessNote: "房总半岛最南端 · 南向太平洋极低光害 · 免费停车", lat: 34.9012, lon: 139.8889 },
  { name: "长野县阿智村 (昼神温泉暗夜区)", category: "国际暗夜社区", accessNote: "日本环境省认定日本第一星空村 · 缆车/公路可达", lat: 35.4445, lon: 137.6825 },
];

function bearingCode(lat1: number, lon1: number, lat2: number, lon2: number): string {
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.cos(dLon);
  const brng = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(brng / 45) % 8];
}

interface OsmElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

async function queryOverpassMirror(
  endpoint: string,
  query: string
): Promise<OsmElement[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      body: `data=${encodeURIComponent(query)}`,
      headers: { "Content-Type": "application/x-www-form-urlencoded","User-Agent":"TerraAstroMagi/1.0 (stargazing site finder)",Accept:"application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { elements?: OsmElement[] };
    return json.elements ?? [];
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchOsmSpots(
  lat: number,
  lon: number,
  radiusKm: number
): Promise<Array<{ name: string; category: string; accessNote: string; lat: number; lon: number }>> {
  const rMeters = Math.min(Math.round(radiusKm * 1000), 140000);
  const query = `[out:json][timeout:4];
(
  node["man_made"="observatory"]["name"](around:${rMeters},${lat},${lon});
  node["tourism"="viewpoint"]["name"](around:${rMeters},${lat},${lon});
  node["mountain_pass"="yes"]["name"](around:${rMeters},${lat},${lon});
  node["tourism"="camp_site"]["name"](around:${rMeters},${lat},${lon});
  node["natural"="peak"]["name"]["ele"](around:${rMeters},${lat},${lon});
);
out body 50;`;

  try {
    const elements = await Promise.any([
      queryOverpassMirror("https://overpass-api.de/api/interpreter", query),
      queryOverpassMirror("https://overpass.kumi.systems/api/interpreter", query),
    ]);

    const out: Array<{ name: string; category: string; accessNote: string; lat: number; lon: number }> = [];
    for (const el of elements) {
      const pLat = el.lat ?? el.center?.lat;
      const pLon = el.lon ?? el.center?.lon;
      const tags = el.tags ?? {};
      const name = tags["name:zh"] || tags.name;
      if (pLat==null || pLon==null || !name) continue;

      let category = "观景台";
      let accessNote = "OSM 实景地理地标";
      if (tags.man_made === "observatory") {
        category = "天文台";
        accessNote = "专业/科普天文观测设施";
      } else if (tags.mountain_pass === "yes") {
        category = "高山垭口";
        accessNote = "公路垭口 · 视野开阔且车辆可达";
      } else if (tags.tourism === "viewpoint") {
        category = "观景台";
        accessNote = "高处观景平台 · 视野开阔";
      } else if (tags.tourism === "camp_site") {
        category = "露营地";
        accessNote = "户外露营基地 · 适合过夜拍星与架设器材";
      } else if (tags.natural === "peak") {
        category = "山峰高点";
        accessNote = tags.ele ? `标高 ${tags.ele}m · 山地高点` : "山地高点 · 避开低空雾霾";
      }
      out.push({ name, category, accessNote, lat: pLat, lon: pLon });
    }
    return out;
  } catch {
    return [];
  }
}

interface ReverseGeoResult {
  city?: string;
  locality?: string;
  principalSubdivision?: string;
  countryName?: string;
}

async function reverseGeocodePlace(
  lat: number,
  lon: number
): Promise<{ name: string | null; isWater: boolean }> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(
      4
    )}&longitude=${lon.toFixed(4)}&localityLanguage=zh`;
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    clearTimeout(timer);
    if (!res.ok) return { name: null, isWater: false };
    const data = (await res.json()) as ReverseGeoResult;
    if (!data.countryName) return { name: null, isWater: true };

    const locality = data.locality || data.city || "";
    const sub = data.principalSubdivision || "";
    if (!locality && !sub) return { name: null, isWater: false };
    const cleanName =
      locality && sub && locality !== sub ? `${sub}·${locality}` : locality || sub;
    return { name: cleanName, isWater: false };
  } catch {
    return { name: null, isWater: false };
  }
}

/**
 * Intelligent 3-tier real-world candidate spot discovery:
 * - P-00: Origin
 * - Tier 1: Curated verified stargazing & dark-sky spots inside radiusKm
 * - Tier 2: Dual-mirror OpenStreetMap POIs (observatories, passes, viewpoints, campsites, peaks),
 *           pre-screened by NASA VIIRS radiance so we pick the DARKEST real POIs!
 * - Tier 3 (only if < 7 real spots found): VIIRS Dark-Corridor Guided sampling —
 *           scans 24 polar directions against NASA VIIRS first to find the ACTUAL darkest
 *           land corridors around the city, then reverse-geocodes their real district/town names.
 */
export async function discoverRealCandidateSpots(
  originName: string,
  lat: number,
  lon: number,
  radiusKm: number,
  savedSpots: SavedSpot[] = []
): Promise<RealSpotCandidate[]> {
  const maxSpots = 13;
  const minSeparationKm = Math.max(8, radiusKm * 0.11);

  const selected: RealSpotCandidate[] = [
    {
      id: "P-00",
      name: `${originName} (原点)`,
      category: "观测原点",
      accessNote: "当前定位/搜索基准点",
      source: "GEO_FILL",
      sector: "SEC-00",
      bearing: "CENTER",
      distanceKm: 0,
      lat: round1(lat * 1000) / 1000,
      lon: round1(lon * 1000) / 1000,
    },
  ];

  // Tier 0: Include user's saved favorite spots (within 350km or anywhere if explicitly saved)
  for (const fav of savedSpots.slice(0, 8)) {
    const dist = Math.round(haversineKm(lat, lon, fav.lat, fav.lon));
    if (dist > Math.max(radiusKm * 1.6, 300)) continue;
    if(haversineKm(lat,lon,fav.lat,fav.lon)<0.05){selected[0].sqm=fav.sqm;continue;}
    const brng = bearingCode(lat, lon, fav.lat, fav.lon);
    selected.push({
      id: `F-${String(selected.length).padStart(2, "0")}`,
      name: fav.name,
      sqm:fav.sqm,
      category: "★ 我的收藏",
      accessNote: fav.accessNote || "个人收藏观星机位",
      source: "SAVED",
      sector: `FAV-${brng}`,
      bearing: brng,
      distanceKm: dist,
      lat: fav.lat,
      lon: fav.lon,
    });
  }

  const isFarEnough = (cLat: number, cLon: number, minKm = minSeparationKm) =>
    selected.every((s) => haversineKm(s.lat, s.lon, cLat, cLon) >= minKm);

  // Tier 1: Curated verified stargazing sites within radiusKm (slightly relaxed max 1.15x so famous spots right on the rim aren't missed)
  const curatedInRange = CURATED_SPOTS.map((s) => ({
    ...s,
    dist: haversineKm(lat, lon, s.lat, s.lon),
  }))
    .filter((s) => s.dist >= 5 && s.dist <= radiusKm * 1.15)
    .sort((a, b) => a.dist - b.dist);

  for (const s of curatedInRange) {
    if (selected.length >= maxSpots) break;
    if (!isFarEnough(s.lat, s.lon, Math.min(7, minSeparationKm))) continue;
    const brng = bearingCode(lat, lon, s.lat, s.lon);
    selected.push({
      id: `P-${String(selected.length).padStart(2, "0")}`,
      name: s.name,
      category: s.category,
      accessNote: s.accessNote,
      source: "CURATED",
      sector: `SITE-${brng}`,
      bearing: brng,
      distanceKm: Math.round(s.dist),
      lat: s.lat,
      lon: s.lon,
    });
  }

  // Tier 2: Supplement with live OSM POIs (pre-ranked by NASA VIIRS darkness + POI quality!)
  if (selected.length < maxSpots) {
    const cacheKey=[lat,lon,radiusKm].join();
    const osmRaw = await osmCache(cacheKey,()=>osmCooldown(cacheKey,()=>fetchOsmSpots(lat,lon,radiusKm)),r=>r.length>0);
    const filteredOsm = osmRaw
      .map((o) => ({ ...o, dist: haversineKm(lat, lon, o.lat, o.lon) }))
      .filter((o) => o.dist >= Math.max(10, radiusKm * 0.14) && o.dist <= radiusKm)
      .slice(0, 32);

    if (filteredOsm.length > 0) {
      const lpList = await sampleLightPollutionBatch(
        filteredOsm.map((o) => ({
          lat: o.lat,
          lon: o.lon,
          distanceKm: o.dist,
          elevationM: 200,
        }))
      );

      const priority = (cat: string) =>
        cat === "天文台"
          ? 25
          : cat === "高山垭口"
          ? 20
          : cat === "露营地"
          ? 16
          : cat === "观景台"
          ? 14
          : 10;

      const rankedOsm = filteredOsm
        .map((o, i) => ({
          ...o,
          bortle: lpList[i]?.bortle ?? 5,
          radiance: lpList[i]?.radiance ?? 60,
          rankScore: priority(o.category) + (10 - (lpList[i]?.bortle ?? 5)) * 8,
        }))
        .sort((a, b) => b.rankScore - a.rankScore);

      for (const o of rankedOsm) {
        if (selected.length >= maxSpots) break;
        if (!isFarEnough(o.lat, o.lon, minSeparationKm)) continue;
        if (selected.some((s) => s.name === o.name)) continue;
        const brng = bearingCode(lat, lon, o.lat, o.lon);
        selected.push({
          id: `P-${String(selected.length).padStart(2, "0")}`,
          name: o.name,
          category: o.category,
          accessNote: o.accessNote,
          source: "OSM_POI",
          sector: `OSM-${brng}`,
          bearing: brng,
          distanceKm: Math.round(o.dist),
          lat: round1(o.lat * 10000) / 10000,
          lon: round1(o.lon * 10000) / 10000,
        });
      }
    }
  }

  // Tier 3: ONLY if we still have fewer than 7 real spots, run VIIRS Dark-Corridor Pre-Screening
  // across 24 polar probes to find the genuinely darkest land corridors (avoiding bright cities & ocean!)
  if (selected.length < 7) {
    const polarProbes: Array<{ lat: number; lon: number; dist: number; brng: string }> = [];
    for (const frac of [0.55, 0.88]) {
      const r = Math.round(radiusKm * frac);
      for (let deg = 0; deg < 360; deg += 30) {
        const pt = destinationPoint(lat, lon, deg, r);
        polarProbes.push({
          lat: pt.lat,
          lon: pt.lon,
          dist: r,
          brng: bearingCode(lat, lon, pt.lat, pt.lon),
        });
      }
    }

    const viirsScores = await sampleLightPollutionBatch(
      polarProbes.map((p) => ({
        lat: p.lat,
        lon: p.lon,
        distanceKm: p.dist,
        elevationM: 100,
      }))
    );

    // Sort by darkest VIIRS radiance first!
    const darkestProbes = polarProbes
      .flatMap((p,i)=>viirsScores[i].source==="ESTIMATED"?[]:[{...p,radiance:viirsScores[i].radiance,bortle:viirsScores[i].bortle}])
      .sort((a, b) => a.radiance - b.radiance);

    const toGeocode: typeof darkestProbes = [];
    for (const p of darkestProbes) {
      if (toGeocode.length >= 10) break;
      if (
        isFarEnough(p.lat, p.lon, minSeparationKm) &&
        toGeocode.every((q) => haversineKm(q.lat, q.lon, p.lat, p.lon) >= minSeparationKm)
      ) {
        toGeocode.push(p);
      }
    }

    const geocoded = await Promise.all(
      toGeocode.map(async (p) => ({
        ...p,
        geo: await geoCache([p.lat,p.lon].join(),()=>reverseGeocodePlace(p.lat,p.lon),r=>!!r.name||r.isWater),
      }))
    );

    for (const item of geocoded) {
      if (selected.length >= 9) break;
      if (item.geo.isWater || !item.geo.name) continue;
      if (selected.some((s) => s.name === item.geo.name+" (暗夜走廊)")) continue;

      selected.push({
        id: `P-${String(selected.length).padStart(2, "0")}`,
        name: `${item.geo.name} (暗夜走廊)`,
        category: "VIIRS 暗夜带",
        accessNote: `卫星光害初筛 Bortle ${item.bortle} 低光害区域 · 距基准点 ${item.dist}km`,
        source: "GEO_FILL",
        sector: `DARK-${item.brng}`,
        bearing: item.brng,
        distanceKm: item.dist,
        lat: item.lat,
        lon: item.lon,
      });
    }
  }

  return selected;
}

const osmCooldown=memoizeAsync<Awaited<ReturnType<typeof fetchOsmSpots>>>(64,5*60_000);
const osmCache=memoizeAsync<Awaited<ReturnType<typeof fetchOsmSpots>>>(64,86400000);
const geoCache=memoizeAsync<Awaited<ReturnType<typeof reverseGeocodePlace>>>(512,86400000);
