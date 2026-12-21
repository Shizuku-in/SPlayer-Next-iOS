#pragma once

#include <stdbool.h>
#include <stddef.h>

typedef struct RuntimeHost RuntimeHost;
// 回调在核心线程执行，字符串仅在回调期间有效
typedef void (*SPlayerNotify)(const char *json);
// path 为空时释放一次目录访问
typedef bool (*SPlayerFolder)(const char *id, char *path, size_t size);
RuntimeHost *splayer_start(const char *bundle, const char *database, const char *documents, const char *cache, SPlayerFolder folder, SPlayerNotify notify);
bool splayer_send(const RuntimeHost *host, const char *json);
void splayer_free(RuntimeHost *host);
