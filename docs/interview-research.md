# 真实编程面试是怎么进行的（调研，2026-11-23）

> 用途：给 Speakthrough 的 AI 面试官定行为规则。结论已经写进 [SPEC.md](SPEC.md) 第 4 节，示意页 [walkthrough.html](walkthrough.html) 演示了两种不同顺序。
> 方法：下载 20 个 YouTube 编程面试视频的英文字幕，6 个子代理逐场整理时间线（谁在主导、每一步发生在第几分钟、面试官每次插话的原因和方式），再汇总。字幕不标说话人，靠上下文判断；拿不准的地方标了"不确定"。

## 看了哪 20 场

| # | 视频 | 公司风格 | 题目 | 结果 |
|---|---|---|---|---|
| 1 | [Life at Google 官方示范](https://www.youtube.com/watch?v=XKu_SEDAykw) | Google | 两数之和（有序 → 无序 → 1000 万个数） | 表现很好 |
| 2 | [Google India 工程师模拟](https://www.youtube.com/watch?v=21pmwl0hrME) | Google | 同上 | 表现很好 |
| 3 | [Amazon 官方编程示范](https://www.youtube.com/watch?v=mjZpZ_wcYFg) | Amazon | 游程编码（一个人讲，没有面试官） | — |
| 4 | [Meta 模拟，通过](https://www.youtube.com/watch?v=1MPEJ2j0z34) | Meta | 两道：自定义排序、根到叶数字之和 | 通过 |
| 5 | [Clément × 大学生](https://www.youtube.com/watch?v=3Q_oYDQ2whs) | Google | 日历找空闲（很难） | Hire |
| 6 | [Clément × 普通工程师](https://www.youtube.com/watch?v=rw4s4M3hFfs) | Google | 找公寓（很难）+ 第二题口头 | Strong hire |
| 7 | [NeetCode × Meta 实习生](https://www.youtube.com/watch?v=46dZH7LDbf8) | Google | O(1) 插入/删除/随机 + 允许重复 + 线程安全 | Hire |
| 8 | [interviewing.io，Python](https://www.youtube.com/watch?v=mDYOy7k8kOQ) | 通用 | 三道：数字替换、过河、前 k 大 | 表现好 |
| 9 | [interviewing.io，Go，微软工程师](https://www.youtube.com/watch?v=jdY7PUSlxQE) | 微软 | 最近的 k 个点 + PB 级数据 | 大概率进下一轮 |
| 10 | [interviewing.io，First Missing Positive](https://www.youtube.com/watch?v=eI_IULIoE64) | FAANG | 缺失的最小非负数（难） | 反馈：没接住提示 |
| 11 | [Alpha-Code × Meta 工程师](https://www.youtube.com/watch?v=TAqMuai7zB4) | Meta | 实现最大堆 + heapify + 比较器 | 介于 hire 和 strong hire 之间 |
| 12 | [Alpha-Code，Lean No Hire](https://www.youtube.com/watch?v=ytzrJmfGgQ0) | Meta | 两道：删括号、造最大岛 | 偏不录用 |
| 13 | [Exponent，移动零](https://www.youtube.com/watch?v=56QSCo2gBfA) | Google | 移动零（简单） | 表现很好 |
| 14 | [Exponent，两个有序数组的中位数](https://www.youtube.com/watch?v=zpCsJyRC0qc) | Amazon | 中位数（难） | 表现好 |
| 15 | [Meta 电话面](https://www.youtube.com/watch?v=_LMsWiHu-Dk) | Meta | 两道：回文、子数组和 + 允许负数 | 进下一轮 |
| 16 | [PKodes × Google 工程师](https://www.youtube.com/watch?v=svghH8P1uG4) | Google | 数岛屿 + 岛屿大小 + 斜向相连 | 通过 |
| 17 | [Sajjaad × 资深工程师](https://www.youtube.com/watch?v=sp0W5UYPUo8) | Google | 最小时间差 | 表现很好 |
| 18 | [Amazon 模拟，被拒的错误](https://www.youtube.com/watch?v=IXeNV_2HjIQ) | Amazon | 解码字符串 | 没做出来 |
| 19 | [Amazon 工程师 × 学生](https://www.youtube.com/watch?v=JLjacyDyr50) | Amazon | 整数拆分、恢复 BST | 两道都没做出 |
| 20 | [别家的 AI 面试官](https://www.youtube.com/watch?v=qskEJ6X0wR0) | Amazon | 最长不重复子数组（和我们示意页同一类题） | AI 给 strong hire |

## 结论

### 1. 有骨架，但顺序每场都不一样

大致骨架：开场 → 念题 + 1–2 个例子 → 复述和澄清 → 讲思路（面试官追问）→ 面试官放行 → 写代码 → 说写完了 → 验证 → 修 bug → 复杂度 → 追问或第二道题 → 自评 → 反馈 → 候选人提问。

实际顺序的变化：
- **复杂度**什么时候讲都有：写代码前（最多，常作为放行前的一步）、写完后、测试后。**已经讲过的，没有一个面试官在结尾再问一遍。**
- **边界情况**大多由候选人自己在澄清或写代码时提出。面试官很少当场提醒；漏掉的悄悄记下，反馈时才说（#4、#7、#9、#15）。
- **理解错题**可能很晚才暴露，面试官发现后直接重讲要求（#6 第 10 分钟）。
- **改约束**的时机：讲思路时（#4 不许递归）、写代码中途打断（#1"不再保证有序"）、写完之后（#2、#7）。

### 2. 暴力解：从没有面试官要求把它写出来

- 直接讲最优解 → 面试官直接接受，最多问一句复杂度或某个细节（#8 第二题、#12、#16、#17）。
- 先讲暴力解 → 面试官问复杂度，再问 "Can you do better?"。常**点名浪费的资源**："数组已经排好序了，能利用吗？""你用了多少额外空间？"（#1、#2、#13、#14）。
- 自己先写了能跑但不是最优的解 → 面试官让他写完、确认能跑，再要求优化（#7、#10、#17）。
- 卡住、连暴力解都想不出 → 面试官才说"先想想暴力解"，作为救场提示（#19）。

### 3. 写代码前的放行

多数面试官在写代码前要对齐思路："Sounds good, can we code this out?"。严格的会要求先用例子走一遍思路（#1、#19）。候选人没讲思路就开始写时：有的面试官问 "Do you want to discuss it before writing?"（#18），有的不拦（#7、#17）。不拦的情况下，问题后面才暴露出来，代价更大。

### 4. 写代码时面试官基本不说话

面试官只在这几种情况插话：
- 候选人理解错题。
- 明显的逻辑漏洞。
- 帮候选人减负："Don't worry about typing"、"Just assume we have it"。
- 回答候选人问的时间。
- 补充一条规则堵住捷径，比如"你自己处理 k，不要用库"（#9）。

### 5. 说"写完了"之后

- 最常见的是 "Can you walk me through a test case?"；候选人已经在走例子的话，就不再要求（#4、#7、#16、#15）。
- 候选人拒绝多测，面试官就直接给一个会出错的输入（#15 全是下划线的字符串），并把"拒绝多测"记为扣分。
- 发现 bug 时，严格的面试官不直接说，给输入或问引导问题，让候选人自己找（#8、#12、#17）；合作型的会指出位置，甚至口述改法（#11、#14、#18）。时间紧时都会直接说。
- **19 场真人面试里只有 7 场真的运行了代码**（编辑器支持运行时：#8、#10、#11、#13、#14、#17、#18）；其余是在 Google Doc 或白板上手动走例子。

### 6. 提示是一级一级加的

典型阶梯（#7、#9、#10、#12、#18、#19）：
1. 确认方向（"You're on the right track"）。
2. 引导问题（"How much space are you using?"）。
3. 更窄的问题或二选一（"Heapify the input, or insert one by one?"）。
4. 点名技巧（"Think in the recursive fashion"）。
5. 直接说关键一步。
6. 换下一题。

每用一级都会影响评分。#4 的面试官说，"换个方法试试"不算提示，一步步带着走才算。

### 7. 写完以后做什么，取决于剩余时间

- **时间多**：
  - 再优化（#17 优化了两次）
  - 变体题（#7、#15、#16）
  - 改约束（#2、#4）
  - 大数据或分布式（#1、#9）
  - 线程安全（#7）
  - 改代码质量（#6、#11）
  - 第二道题（#4、#12、#15）
- **剩约 10 分钟**：只口头讨论，不写代码（#6、#8）。
- **到时间**：直接停下，哪怕还没走例子（#12）。

### 8. 收尾

很多面试官先问 "How do you think it went?"，让候选人自评，再给反馈（#5、#11、#12、#13、#14）。之后是 "Do you have any questions for me?"。

### 9. 别家 AI 面试官（#20）的问题

- 几乎只在候选人问"这样对吗"时才回应，而且每次都说对。
- 从不质疑，不管时间，不追问变体，也没有第二道题。
- 两位真人面试官会质疑错误的复杂度，会管时间，会加约束、出变体。

这正是我们要做得不一样的地方。

## 面试官常用说法（做 prompt 的素材）

| 动作 | 说法 |
|---|---|
| 邀请提问 | "Feel free to ask me any questions." |
| 放行 | "Sounds good, can we code this out?" / "Go ahead and code it." |
| 问复杂度 | "What would be the time and space complexity?" |
| 要求优化 | "Can you do better?" / "Is there a way to take advantage of that?" / "How much space are you using?" |
| 说不清楚 | "Can you walk me through that with the example?" |
| 卡住时先确认 | "You're on the right track." |
| 减负 | "Don't worry about that, just assume we have it." |
| 写完后 | "Can you walk me through a test case?" / "Is this your complete solution?" |
| 引导找 bug | "What does your code return for …?" / "Would you like to double check that?" |
| 时间 | "We have about 10 minutes left." / "In the interest of time…" |
| 追问 | "What if the input didn't fit in memory?" / "What if negatives were allowed?" |
| 口头即可 | "You don't have to code it. How would you approach it?" |
| 收尾 | "How do you think it went?" / "Do you have any questions for me?" |
