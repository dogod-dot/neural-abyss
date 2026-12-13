/**
 * dsh-neural-abyss-bg — Host 侧入口。
 *
 * 背景层完全在浏览器里跑（client.js 注册到 shell.overlay），Host 侧没有行为，
 * 只保留一个空的 apply，好让 profile 能把它当作普通插件加载。
 */
export function apply() { /* 无 Host 行为 */ }
