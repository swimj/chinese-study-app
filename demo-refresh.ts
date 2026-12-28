import { repeatsRefreshMaterial, type RefreshPair, type RefreshRequest } from './src/tutor/situations/refresh.ts';

// Each pair is for a particular use. These scenes are authored examples; the
// journal supplies the callback from an actual encounter at display time.
const pairs: Record<string, { sense: RegExp; pair: RefreshPair }> = {
  分心: {
    sense: /distract|attention|focus/i,
    pair: {
      sentence: '台下有人走来走去，连台上的演员都分心了。',
      note: '分心 (fēnxīn) means to get distracted. Here the movement in the audience pulls the actor’s attention away.',
      recall: {
        prompt: '开车的时候别跟我讲笑话，我会____的。', hint: 'get distracted', translation: 'Don’t tell me jokes while I’m driving. I’ll get distracted.',
        accepted: [],
        explanation: '我会分心的 explains why the driver wants to save the jokes for later.',
      },
    },
  },
  鸟食: {
    sense: /bird|seed/i,
    pair: {
      sentence: '她把鸟食装进铁盒里，免得老鼠半夜偷吃。',
      note: '鸟食 (niǎoshí) is food put out for birds, such as seed.',
      recall: {
        prompt: '请问，____放在哪个货架上？', hint: 'bird food', translation: 'Excuse me, which shelf is the bird food on?',
        accepted: ['鳥食'],
        explanation: '请问，鸟食放在哪个货架上？ asks which shelf holds the bird food.',
      },
    },
  },
  透透气: {
    sense: /air|breather|change of scene/i,
    pair: {
      sentence: '排练中间，大家放下乐器，到院子里透透气。',
      note: '透透气 (tòu tou qì) means to take a short breather or get some fresh air.',
      recall: {
        prompt: '长途车终于停在服务区了，我想下去____。', hint: 'get some fresh air', translation: 'The bus finally stopped at a rest area. I’d like to get off for some fresh air.',
        accepted: ['透透氣'],
        explanation: '下去透透气 is stepping off for a little fresh air before the journey continues.',
      },
    },
  },
  报备: {
    sense: /notif|inform|record|report|heads.up/i,
    pair: {
      sentence: '周五想在家办公的同事，记得提前跟组长报备。',
      note: '报备 (bàobèi) means to notify someone so they know about a plan or have it on record.',
      recall: {
        prompt: '学校要求带队老师把校外活动的路线提前向校方____。', hint: 'formally report', translation: 'The school requires trip leaders to report the route for off-campus activities to the school in advance.',
        accepted: ['報備'],
        explanation: '向校方报备 means to notify the school formally about the plan.',
      },
    },
  },
  挪: {
    sense: /move|shift|relocate/i,
    pair: {
      sentence: '窗边太晒了，我把花盆挪到了门口。',
      note: '挪 (nuó) means to shift something to another spot.',
      recall: {
        prompt: '麻烦把椅子往旁边____一下，轮椅得从这儿过。', hint: 'shift', translation: 'Could you shift the chair to the side? A wheelchair needs to get through here.',
        accepted: [],
        explanation: '往旁边挪一下 asks for a small shift to the side.',
      },
    },
  },
};

/** Unknown or exhausted offline material leaves the ordinary practice path available. */
export function demoRefresh(target: RefreshRequest): RefreshPair | undefined {
  const example = Object.hasOwn(pairs, target.form) ? pairs[target.form] : undefined;
  if (!example || !example.sense.test(target.gloss ?? '') || repeatsRefreshMaterial(target, example.pair)) return undefined;
  return example.pair;
}
