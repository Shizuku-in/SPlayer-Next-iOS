#pragma once

#include <stdbool.h>

typedef struct RuntimeHost RuntimeHost;
// 回调在核心线程执行，字符串仅在回调期间有效
typedef void (*SPlayerNotify)(const char *json);
RuntimeHost *splayer_start(const char *bundle, const char *database, const char *documents, SPlayerNotify notify);
bool splayer_send(const RuntimeHost *host, const char *json);
void splayer_free(RuntimeHost *host);
