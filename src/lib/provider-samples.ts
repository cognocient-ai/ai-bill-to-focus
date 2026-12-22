// Synthetic provider exports for the converter's "try a sample bill" buttons.
// Same rows as focus-cli/test/fixtures (made-up org, project and key names).
// The Anthropic pair prices exactly: 100k uncached input, 40k 5-min cache
// writes, 200k cache reads and 20k output tokens of Claude Sonnet 4.6.

import type { ConverterId } from './engine'

export const PROVIDER_SAMPLES: Record<ConverterId, { cost: string; usage: string | null }> = {
  anthropic: {
    cost: "usage_date_utc,model,workspace,api_key,usage_type,context_window,token_type,cost_usd,list_price_usd,cost_type,inference_geo,speed,api_key_id,api_key_status\n2026-10-01,Claude Sonnet 4.6,Default,example-key,message,≤ 200k,input_no_cache,0.30,0.30,token,--,--,apikey_01Example,active\n2026-10-01,Claude Sonnet 4.6,Default,example-key,message,≤ 200k,input_cache_write_5m,0.15,0.15,token,--,--,apikey_01Example,active\n2026-10-01,Claude Sonnet 4.6,Default,example-key,message,≤ 200k,input_cache_read,0.06,0.06,token,--,--,apikey_01Example,active\n2026-10-01,Claude Sonnet 4.6,Default,example-key,message,≤ 200k,output,0.30,0.30,token,--,--,apikey_01Example,active\n2026-10-01,--,Default,example-key,--,--,--,0.01,0.01,web_search,--,--,apikey_01Example,active\n",
    usage: "usage_date_utc,model_version,api_key,workspace,usage_type,context_window,usage_input_tokens_no_cache,usage_input_tokens_cache_write_5m,usage_input_tokens_cache_write_1h,usage_input_tokens_cache_read,usage_output_tokens,web_search_count,inference_geo,speed\n2026-10-01,claude-sonnet-4-6,example-key,Default,message,≤ 200k,100000,40000,0,200000,20000,0,--,--\n",
  },
  openai: {
    cost: "start_time,end_time,start_time_iso,end_time_iso,amount_value,amount_currency,line_item,project_id,organization_id,project_name,organization_name\n1790812800,1790899200,2026-10-01T00:00:00+00:00,2026-10-02T00:00:00+00:00,0.25,usd,\"gpt-4o-2024-08-06, input\",proj_abc,org_123,Search,Example Org\n1790812800,1790899200,2026-10-01T00:00:00+00:00,2026-10-02T00:00:00+00:00,0.025,usd,\"gpt-4o-2024-08-06, cached input\",proj_abc,org_123,Search,Example Org\n1790812800,1790899200,2026-10-01T00:00:00+00:00,2026-10-02T00:00:00+00:00,0.3,usd,\"gpt-4o-2024-08-06, output\",proj_abc,org_123,Search,Example Org\n1790812800,1790899200,2026-10-01T00:00:00+00:00,2026-10-02T00:00:00+00:00,0.05,usd,web search tool calls,proj_abc,org_123,Search,Example Org\n1790899200,1790985600,2026-10-02T00:00:00+00:00,2026-10-03T00:00:00+00:00,0.0,usd,\"gpt-4o-mini-2024-07-18, input\",proj_abc,org_123,Search,Example Org\n",
    usage: "start_time,end_time,start_time_iso,end_time_iso,input_tokens,output_tokens,input_cached_tokens,input_audio_tokens,output_audio_tokens,num_model_requests,project_id,user_id,api_key_id,model,batch\n1790812800,1790899200,2026-10-01T00:00:00+00:00,2026-10-02T00:00:00+00:00,120000,30000,20000,0,0,140,proj_abc,,,gpt-4o-2024-08-06,False\n",
  },
  together: {
    cost: "Date,Line Item,Dimensions,Quantity,Unit Price (USD),Amount (USD)\n2026-10-01,meta-llama/Llama-3.3-70B-Instruct-Turbo,input tokens,1.5,0.88,1.32\n2026-10-01,meta-llama/Llama-3.3-70B-Instruct-Turbo,output tokens,0.5,0.88,0.44\n2026-10-02,Fine-tuning,,0,0,0\n",
    usage: null,
  },
}
