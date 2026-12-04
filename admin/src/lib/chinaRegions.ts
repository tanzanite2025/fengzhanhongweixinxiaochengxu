export interface ProvinceDef {
  name: string;
  cities: string[];
}

export interface RegionGroupDef {
  group: string;
  provinces: ProvinceDef[];
}

export const CHINA_REGION_GROUPS: RegionGroupDef[] = [
  {
    group: '华东地区',
    provinces: [
      {
        name: '上海',
        cities: ['黄浦区', '徐汇区', '长宁区', '静安区', '普陀区', '虹口区', '杨浦区', '浦东新区', '闵行区', '宝山区', '嘉定区', '金山区', '松江区', '青浦区', '奉贤区', '崇明区']
      },
      {
        name: '江苏',
        cities: ['南京市', '无锡市', '徐州市', '常州市', '苏州市', '南通市', '连云港市', '淮安市', '盐城市', '扬州市', '镇江市', '泰州市', '宿迁市']
      },
      {
        name: '浙江',
        cities: ['杭州市', '宁波市', '温州市', '嘉兴市', '湖州市', '绍兴市', '金华市', '衢州市', '舟山市', '台州市', '丽水市']
      },
      {
        name: '安徽',
        cities: ['合肥市', '芜湖市', '蚌埠市', '淮南市', '马鞍山市', '淮北市', '铜陵市', '安庆市', '黄山市', '滁州市', '阜阳市', '宿州市', '六安市', '亳州市', '池州市', '宣城市']
      },
      {
        name: '福建',
        cities: ['福州市', '厦门市', '莆田市', '三明市', '泉州市', '漳州市', '南平市', '龙岩市', '宁德市']
      },
      {
        name: '江西',
        cities: ['南昌市', '景德镇市', '萍乡市', '九江市', '新余市', '鹰潭市', '赣州市', '吉安市', '宜春市', '抚州市', '上饶市']
      },
      {
        name: '山东',
        cities: ['济南市', '青岛市', '淄博市', '枣庄市', '东营市', '烟台市', '潍坊市', '济宁市', '泰安市', '威海市', '日照市', '临沂市', '德州市', '聊城市', '滨州市', '菏泽市']
      }
    ]
  },
  {
    group: '华北地区',
    provinces: [
      {
        name: '北京',
        cities: ['东城区', '西城区', '朝阳区', '丰台区', '石景山区', '海淀区', '门头沟区', '房山区', '通州区', '顺义区', '昌平区', '大兴区', '怀柔区', '平谷区', '密云区', '延庆区']
      },
      {
        name: '天津',
        cities: ['和平区', '河东区', '河西区', '南开区', '河北区', '红桥区', '东丽区', '西青区', '津南区', '北辰区', '武清区', '宝坻区', '滨海新区', '宁河区', '静海区', '蓟州区']
      },
      {
        name: '河北',
        cities: ['石家庄市', '唐山市', '秦皇岛市', '邯郸市', '邢台市', '保定市', '张家口市', '承德市', '沧州市', '廊坊市', '衡水市']
      },
      {
        name: '山西',
        cities: ['太原市', '大同市', '阳泉市', '长治市', '晋城市', '朔州市', '晋中市', '运城市', '忻州市', '临汾市', '吕梁市']
      },
      {
        name: '内蒙古',
        cities: ['呼和浩特市', '包头市', '乌海市', '赤峰市', '通辽市', '鄂尔多斯市', '呼伦贝尔市', '巴彦淖尔市', '乌兰察布市', '兴安盟', '锡林郭勒盟', '阿拉善盟']
      }
    ]
  },
  {
    group: '华南地区',
    provinces: [
      {
        name: '广东',
        cities: ['广州市', '韶关市', '深圳市', '珠海市', '汕头市', '佛山市', '江门市', '湛江市', '茂名市', '肇庆市', '惠州市', '梅州市', '汕尾市', '河源市', '阳江市', '清远市', '东莞市', '中山市', '潮州市', '揭阳市', '云浮市']
      },
      {
        name: '广西',
        cities: ['南宁市', '柳州市', '桂林市', '梧州市', '北海市', '防城港市', '钦州市', '贵港市', '玉林市', '百色市', '贺州市', '河池市', '来宾市', '崇左市']
      },
      {
        name: '海南',
        cities: ['海口市', '三亚市', '三沙市', '儋州市', '五指山市', '琼海市', '文昌市', '万宁市', '东方市']
      }
    ]
  },
  {
    group: '华中地区',
    provinces: [
      {
        name: '河南',
        cities: ['郑州市', '开封市', '洛阳市', '平顶山市', '安阳市', '鹤壁市', '新乡市', '焦作市', '濮阳市', '许昌市', '漯河市', '三门峡市', '南阳市', '商丘市', '信阳市', '周口市', '驻马店市']
      },
      {
        name: '湖北',
        cities: ['武汉市', '黄石市', '十堰市', '宜昌市', '襄阳市', '鄂州市', '荆门市', '孝感市', '荆州市', '黄冈市', '咸宁市', '随州市', '恩施州']
      },
      {
        name: '湖南',
        cities: ['长沙市', '株洲市', '湘潭市', '衡阳市', '邵阳市', '岳阳市', '常德市', '张家界市', '益阳市', '郴州市', '永州市', '怀化市', '娄底市', '湘西州']
      }
    ]
  },
  {
    group: '东北地区',
    provinces: [
      {
        name: '辽宁',
        cities: ['沈阳市', '大连市', '鞍山市', '抚顺市', '本溪市', '丹东市', '锦州市', '营口市', '阜新市', '辽阳市', '盘锦市', '铁岭市', '朝阳市', '葫芦岛市']
      },
      {
        name: '吉林',
        cities: ['长春市', '吉林市', '四平市', '辽源市', '通化市', '白山市', '松原市', '白城市', '延边州']
      },
      {
        name: '黑龙江',
        cities: ['哈尔滨市', '齐齐哈尔市', '鸡西市', '鹤岗市', '双鸭山市', '大庆市', '伊春市', '佳木斯市', '七台河市', '牡丹江市', '黑河市', '绥化市', '大兴安岭地区']
      }
    ]
  },
  {
    group: '西南地区',
    provinces: [
      {
        name: '重庆',
        cities: ['万州区', '涪陵区', '渝中区', '大渡口区', '江北区', '沙坪坝区', '九龙坡区', '南岸区', '北碚区', '渝北区', '巴南区', '永川区', '合川区', '江津区']
      },
      {
        name: '四川',
        cities: ['成都市', '自贡市', '攀枝花市', '泸州市', '德阳市', '绵阳市', '广元市', '遂宁市', '内江市', '乐山市', '南充市', '眉山市', '宜宾市', '广安市', '达州市', '雅安市', '巴中市', '资阳市', '阿坝州', '甘孜州', '凉山州']
      },
      {
        name: '贵州',
        cities: ['贵阳市', '六盘水市', '遵义市', '安顺市', '毕节市', '铜仁市', '黔西南州', '黔东南州', '黔南州']
      },
      {
        name: '云南',
        cities: ['昆明市', '曲靖市', '玉溪市', '保山市', '昭通市', '丽江市', '普洱市', '临沧市', '楚雄州', '红河州', '文山州', '西双版纳州', '大理州', '德宏州', '怒江州', '迪庆州']
      },
      {
        name: '西藏',
        cities: ['拉萨市', '日喀则市', '昌都市', '林芝市', '山南市', '那曲市', '阿里地区']
      }
    ]
  },
  {
    group: '西北地区',
    provinces: [
      {
        name: '陕西',
        cities: ['西安市', '铜川市', '宝鸡市', '咸阳市', '渭南市', '延安市', '汉中市', '榆林市', '安康市', '商洛市']
      },
      {
        name: '甘肃',
        cities: ['兰州市', '嘉峪关市', '金昌市', '白银市', '天水市', '武威市', '张掖市', '平凉市', '酒泉市', '庆阳市', '定西市', '陇南市', '临夏州', '甘南州']
      },
      {
        name: '青海',
        cities: ['西宁市', '海东市', '海北州', '黄南州', '海南州', '果洛州', '玉树州', '海西州']
      },
      {
        name: '宁夏',
        cities: ['银川市', '石嘴山市', '吴忠市', '固原市', '中卫市']
      },
      {
        name: '新疆',
        cities: ['乌鲁木齐市', '克拉玛依市', '吐鲁番市', '哈密市', '昌吉州', '博尔塔拉州', '巴音郭楞州', '阿克苏地区', '克孜勒苏州', '喀什地区', '和田地区', '伊犁州', '塔城地区', '阿勒泰地区']
      }
    ]
  },
  {
    group: '港澳台地区',
    provinces: [
      { name: '香港', cities: ['香港岛', '九龙', '新界'] },
      { name: '澳门', cities: ['澳门半岛', '氹仔', '路环'] },
      { name: '台湾', cities: ['台北市', '新北市', '桃园市', '台中市', '台南市', '高雄市'] }
    ]
  }
];

export const ALL_PROVINCE_NAMES: string[] = CHINA_REGION_GROUPS.flatMap((g) =>
  g.provinces.map((p) => p.name)
);

export const REMOTE_PROVINCES: string[] = ['西藏', '新疆', '青海', '甘肃', '宁夏', '内蒙古'];
export const HMT_PROVINCES: string[] = ['香港', '澳门', '台湾'];

const PROVINCE_BY_NAME = new Map<string, ProvinceDef>(
  CHINA_REGION_GROUPS.flatMap((g) => g.provinces.map((p) => [p.name, p]))
);

export function stripProvinceSuffix(raw: string): string {
  return raw
    .trim()
    .replace(/(维吾尔自治区|回族自治区|壮族自治区|自治区|特别行政区|省|市)$/u, '')
    .trim();
}

/**
 * Deduplicate and normalize excluded region entries:
 * - Maps legacy suffixed names (e.g. "西藏自治区") to canonical province names ("西藏")
 * - Removes redundant city selections when the whole province is selected
 * - Collapses into whole province when all built-in cities under a province are selected
 */
export function normalizeExcludedSelections(rawList: string[]): string[] {
  const wholeProvinces = new Set<string>();
  const citiesByProv = new Map<string, Set<string>>();
  const customEntries = new Set<string>();

  for (const raw of rawList) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const slashIdx = trimmed.indexOf('/');
    if (slashIdx === -1) {
      const canonical = stripProvinceSuffix(trimmed);
      if (PROVINCE_BY_NAME.has(canonical)) {
        wholeProvinces.add(canonical);
      } else {
        customEntries.add(trimmed);
      }
    } else {
      const provCanonical = stripProvinceSuffix(trimmed.slice(0, slashIdx));
      const cityName = trimmed.slice(slashIdx + 1).trim();
      if (PROVINCE_BY_NAME.has(provCanonical) && cityName) {
        if (!citiesByProv.has(provCanonical)) {
          citiesByProv.set(provCanonical, new Set());
        }
        citiesByProv.get(provCanonical)!.add(cityName);
      } else {
        customEntries.add(trimmed);
      }
    }
  }

  for (const [provName, citySet] of citiesByProv.entries()) {
    const def = PROVINCE_BY_NAME.get(provName);
    if (def && def.cities.length > 0 && def.cities.every((c) => citySet.has(c))) {
      wholeProvinces.add(provName);
    }
  }

  const ordered: string[] = [];
  for (const group of CHINA_REGION_GROUPS) {
    for (const prov of group.provinces) {
      if (wholeProvinces.has(prov.name)) {
        ordered.push(prov.name);
        continue;
      }
      const selectedCities = citiesByProv.get(prov.name);
      if (selectedCities) {
        for (const city of prov.cities) {
          if (selectedCities.has(city)) {
            ordered.push(`${prov.name}/${city}`);
          }
        }
        for (const city of selectedCities) {
          if (!prov.cities.includes(city)) {
            ordered.push(`${prov.name}/${city}`);
          }
        }
      }
    }
  }
  for (const custom of customEntries) {
    ordered.push(custom);
  }
  return ordered;
}
