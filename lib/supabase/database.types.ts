
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "audit_log": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"id": string,"payload": NonNullable<Json>,"session_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"id"?: string,"payload"?: NonNullable<Json>,"session_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"id"?: string,"payload"?: NonNullable<Json>,"session_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"courts": {
                  Row: {
                    "active": boolean,"created_at": string,"default_tag": string | null,"id": string,"label": string,"sort_order": number,"venue_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"default_tag"?: string | null,"id"?: string,"label": string,"sort_order"?: number,"venue_id": string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"default_tag"?: string | null,"id"?: string,"label"?: string,"sort_order"?: number,"venue_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "courts_venue_id_fkey"
      columns: ["venue_id"]
isOneToOne: false
      referencedRelation: "venues"
      referencedColumns: ["id"]
    }
                  ]
                },"match_players": {
                  Row: {
                    "checked_in_at": string | null,"created_at": string,"match_id": string,"player_id": string,"team": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checked_in_at"?: string | null,"created_at"?: string,"match_id": string,"player_id": string,"team": string
                  }
                  Update: {
                    "checked_in_at"?: string | null,"created_at"?: string,"match_id"?: string,"player_id"?: string,"team"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "match_players_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "matches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "match_players_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "player_match_results"
      referencedColumns: ["match_id"]
    },{
      foreignKeyName: "match_players_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"matches": {
                  Row: {
                    "called_at": string,"confirmed_at": string | null,"confirmed_by": string | null,"confirmed_via": string | null,"court_id": string,"created_at": string,"ended_at": string | null,"engine_score": number | null,"id": string,"reported_by": string | null,"score_a": number | null,"score_b": number | null,"session_id": string,"source": string,"started_at": string | null,"status": Database["public"]['Enums']["match_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "called_at"?: string,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"confirmed_via"?: string | null,"court_id": string,"created_at"?: string,"ended_at"?: string | null,"engine_score"?: number | null,"id"?: string,"reported_by"?: string | null,"score_a"?: number | null,"score_b"?: number | null,"session_id": string,"source"?: string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["match_status"]
                  }
                  Update: {
                    "called_at"?: string,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"confirmed_via"?: string | null,"court_id"?: string,"created_at"?: string,"ended_at"?: string | null,"engine_score"?: number | null,"id"?: string,"reported_by"?: string | null,"score_a"?: number | null,"score_b"?: number | null,"session_id"?: string,"source"?: string,"started_at"?: string | null,"status"?: Database["public"]['Enums']["match_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "matches_confirmed_by_fkey"
      columns: ["confirmed_by"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "matches_court_id_fkey"
      columns: ["court_id"]
isOneToOne: false
      referencedRelation: "courts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "matches_reported_by_fkey"
      columns: ["reported_by"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "matches_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"players": {
                  Row: {
                    "auth_user_id": string | null,"claim_code": string | null,"claimed_at": string | null,"created_at": string,"display_name": string,"dupr_id": string | null,"dupr_rating": number | null,"elo": number | null,"games_total": number,"hide_from_leaderboards": boolean,"id": string,"is_walk_in": boolean,"merged_into": string | null,"self_rating": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auth_user_id"?: string | null,"claim_code"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"display_name": string,"dupr_id"?: string | null,"dupr_rating"?: number | null,"elo"?: number | null,"games_total"?: number,"hide_from_leaderboards"?: boolean,"id"?: string,"is_walk_in"?: boolean,"merged_into"?: string | null,"self_rating"?: number | null
                  }
                  Update: {
                    "auth_user_id"?: string | null,"claim_code"?: string | null,"claimed_at"?: string | null,"created_at"?: string,"display_name"?: string,"dupr_id"?: string | null,"dupr_rating"?: number | null,"elo"?: number | null,"games_total"?: number,"hide_from_leaderboards"?: boolean,"id"?: string,"is_walk_in"?: boolean,"merged_into"?: string | null,"self_rating"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "players_merged_into_fkey"
      columns: ["merged_into"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"rating_events": {
                  Row: {
                    "created_at": string,"elo_after": number | null,"elo_before": number | null,"id": string,"match_id": string | null,"player_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"elo_after"?: number | null,"elo_before"?: number | null,"id"?: string,"match_id"?: string | null,"player_id": string
                  }
                  Update: {
                    "created_at"?: string,"elo_after"?: number | null,"elo_before"?: number | null,"id"?: string,"match_id"?: string | null,"player_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "rating_events_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "matches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "rating_events_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "player_match_results"
      referencedColumns: ["match_id"]
    },{
      foreignKeyName: "rating_events_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    }
                  ]
                },"session_courts": {
                  Row: {
                    "active": boolean,"court_id": string,"created_at": string,"session_id": string,"tag": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"court_id": string,"created_at"?: string,"session_id": string,"tag"?: string | null
                  }
                  Update: {
                    "active"?: boolean,"court_id"?: string,"created_at"?: string,"session_id"?: string,"tag"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_courts_court_id_fkey"
      columns: ["court_id"]
isOneToOne: false
      referencedRelation: "courts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_courts_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"session_join_tokens": {
                  Row: {
                    "created_at": string,"expires_at": string | null,"id": string,"revoked": boolean,"session_id": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"revoked"?: boolean,"session_id": string,"token_hash": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"revoked"?: boolean,"session_id"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_join_tokens_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"session_players": {
                  Row: {
                    "added_by_staff": boolean,"break_started_at": string | null,"court_tag_pref": string | null,"created_at": string,"games_played": number,"id": string,"idle_prompted_at": string | null,"joined_at": string,"kicked_at": string | null,"left_at": string | null,"no_show_count": number,"player_id": string,"rating_changed_at": string | null,"session_id": string,"sit_outs_in_a_row": number,"status": Database["public"]['Enums']["player_status"],"wait_since": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by_staff"?: boolean,"break_started_at"?: string | null,"court_tag_pref"?: string | null,"created_at"?: string,"games_played"?: number,"id"?: string,"idle_prompted_at"?: string | null,"joined_at"?: string,"kicked_at"?: string | null,"left_at"?: string | null,"no_show_count"?: number,"player_id": string,"rating_changed_at"?: string | null,"session_id": string,"sit_outs_in_a_row"?: number,"status"?: Database["public"]['Enums']["player_status"],"wait_since"?: string
                  }
                  Update: {
                    "added_by_staff"?: boolean,"break_started_at"?: string | null,"court_tag_pref"?: string | null,"created_at"?: string,"games_played"?: number,"id"?: string,"idle_prompted_at"?: string | null,"joined_at"?: string,"kicked_at"?: string | null,"left_at"?: string | null,"no_show_count"?: number,"player_id"?: string,"rating_changed_at"?: string | null,"session_id"?: string,"sit_outs_in_a_row"?: number,"status"?: Database["public"]['Enums']["player_status"],"wait_since"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_players_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_players_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"sessions": {
                  Row: {
                    "auto_approve_pairs": boolean,"auto_fill": boolean,"avg_game_seconds": number,"break_timeout_minutes": number | null,"checkin_seconds": number,"created_at": string,"ended_at": string | null,"id": string,"leaderboard_visibility": string,"name": string | null,"paused_at": string | null,"preset": Database["public"]['Enums']["matching_preset"],"stacks_enabled": boolean,"started_at": string | null,"status": Database["public"]['Enums']["session_status"],"tv_rotate_leaderboard": boolean,"venue_id": string,"weights": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_approve_pairs"?: boolean,"auto_fill"?: boolean,"avg_game_seconds"?: number,"break_timeout_minutes"?: number | null,"checkin_seconds"?: number,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"leaderboard_visibility"?: string,"name"?: string | null,"paused_at"?: string | null,"preset"?: Database["public"]['Enums']["matching_preset"],"stacks_enabled"?: boolean,"started_at"?: string | null,"status"?: Database["public"]['Enums']["session_status"],"tv_rotate_leaderboard"?: boolean,"venue_id": string,"weights"?: NonNullable<Json>
                  }
                  Update: {
                    "auto_approve_pairs"?: boolean,"auto_fill"?: boolean,"avg_game_seconds"?: number,"break_timeout_minutes"?: number | null,"checkin_seconds"?: number,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"leaderboard_visibility"?: string,"name"?: string | null,"paused_at"?: string | null,"preset"?: Database["public"]['Enums']["matching_preset"],"stacks_enabled"?: boolean,"started_at"?: string | null,"status"?: Database["public"]['Enums']["session_status"],"tv_rotate_leaderboard"?: boolean,"venue_id"?: string,"weights"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "sessions_venue_id_fkey"
      columns: ["venue_id"]
isOneToOne: false
      referencedRelation: "venues"
      referencedColumns: ["id"]
    }
                  ]
                },"stack_members": {
                  Row: {
                    "created_at": string,"player_id": string,"stack_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"player_id": string,"stack_id": string
                  }
                  Update: {
                    "created_at"?: string,"player_id"?: string,"stack_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "stack_members_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stack_members_stack_id_fkey"
      columns: ["stack_id"]
isOneToOne: false
      referencedRelation: "stacks"
      referencedColumns: ["id"]
    }
                  ]
                },"stacks": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"code": string,"created_at": string,"created_by": string | null,"ended_at": string | null,"games_played": number,"id": string,"kind": Database["public"]['Enums']["stack_kind"],"match_id": string | null,"session_id": string,"status": Database["public"]['Enums']["stack_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"code": string,"created_at"?: string,"created_by"?: string | null,"ended_at"?: string | null,"games_played"?: number,"id"?: string,"kind": Database["public"]['Enums']["stack_kind"],"match_id"?: string | null,"session_id": string,"status"?: Database["public"]['Enums']["stack_status"]
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"code"?: string,"created_at"?: string,"created_by"?: string | null,"ended_at"?: string | null,"games_played"?: number,"id"?: string,"kind"?: Database["public"]['Enums']["stack_kind"],"match_id"?: string | null,"session_id"?: string,"status"?: Database["public"]['Enums']["stack_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "stacks_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stacks_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "matches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "stacks_match_id_fkey"
      columns: ["match_id"]
isOneToOne: false
      referencedRelation: "player_match_results"
      referencedColumns: ["match_id"]
    },{
      foreignKeyName: "stacks_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"venue_staff": {
                  Row: {
                    "created_at": string,"id": string,"role": Database["public"]['Enums']["staff_role"],"user_id": string,"venue_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"role"?: Database["public"]['Enums']["staff_role"],"user_id": string,"venue_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"role"?: Database["public"]['Enums']["staff_role"],"user_id"?: string,"venue_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "venue_staff_venue_id_fkey"
      columns: ["venue_id"]
isOneToOne: false
      referencedRelation: "venues"
      referencedColumns: ["id"]
    }
                  ]
                },"venues": {
                  Row: {
                    "created_at": string,"id": string,"name": string,"rating_mode": Database["public"]['Enums']["rating_mode"],"settings": NonNullable<Json>,"slug": string | null,"timezone": string,"venue_leaderboard_visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"name": string,"rating_mode"?: Database["public"]['Enums']["rating_mode"],"settings"?: NonNullable<Json>,"slug"?: string | null,"timezone"?: string,"venue_leaderboard_visibility"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"name"?: string,"rating_mode"?: Database["public"]['Enums']["rating_mode"],"settings"?: NonNullable<Json>,"slug"?: string | null,"timezone"?: string,"venue_leaderboard_visibility"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "player_match_results": {
                  Row: {
                    "ended_at": string | null,"match_id": string,"partner_id": string | null,"player_id": string,"points_against": number | null,"points_for": number | null,"session_id": string,"team": string,"venue_id": string,"won": boolean | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "match_players_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "matches_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sessions_venue_id_fkey"
      columns: ["venue_id"]
isOneToOne: false
      referencedRelation: "venues"
      referencedColumns: ["id"]
    }
                  ]
                },"session_leaderboard": {
                  Row: {
                    "current_streak": number | null,"display_name": string,"distinct_partners": number | null,"games": number | null,"is_walk_in": boolean,"longest_streak": number | null,"losses": number | null,"player_id": string,"point_diff": number | null,"points_against": number | null,"points_for": number | null,"session_id": string,"win_pct": number | null,"wins": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "match_players_player_id_fkey"
      columns: ["player_id"]
isOneToOne: false
      referencedRelation: "players"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "matches_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "assign_court":
{ Args: { "court": string,"engine_score"?: number,"passed_over"?: (string)[],"picks": Json,"session": string,"source"?: string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"can_view_player":
{ Args: { "player": string }; Returns: boolean
                           },
"can_view_session":
{ Args: { "session": string }; Returns: boolean
                           },
"check_in":
{ Args: { "match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"claim_walk_in":
{ Args: { "code": string,"token": string }; Returns: {
              "added_by_staff": boolean,
"break_started_at": string | null,
"court_tag_pref": string | null,
"created_at": string,
"games_played": number,
"id": string,
"idle_prompted_at": string | null,
"joined_at": string,
"kicked_at": string | null,
"left_at": string | null,
"no_show_count": number,
"player_id": string,
"rating_changed_at": string | null,
"session_id": string,
"sit_outs_in_a_row": number,
"status": Database["public"]['Enums']["player_status"],
"wait_since": string
            }
                          SetofOptions: {
        from: "*"
        to: "session_players"
        isOneToOne: true
        isSetofReturn: false
      } },
"confirm_score":
{ Args: { "agree": boolean,"match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_stack":
{ Args: { "kind": Database["public"]['Enums']["stack_kind"],"session": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_venue":
{ Args: { "name": string,"rating_mode"?: Database["public"]['Enums']["rating_mode"],"slug"?: string,"timezone"?: string }; Returns: {
              "created_at": string,
"id": string,
"name": string,
"rating_mode": Database["public"]['Enums']["rating_mode"],
"settings": NonNullable<Json>,
"slug": string | null,
"timezone": string,
"venue_leaderboard_visibility": string
            }
                          SetofOptions: {
        from: "*"
        to: "venues"
        isOneToOne: true
        isSetofReturn: false
      } },
"current_join_token":
{ Args: { "grace_minutes"?: number,"min_remaining_minutes"?: number,"session": string,"ttl_minutes"?: number }; Returns: Json
                           },
"current_player_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"decline_call":
{ Args: { "match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"expire_calls":
{ Args: { "session": string }; Returns: Json
                           },
"get_my_player":
{ Args: Record<PropertyKey, never>; Returns: {
              "auth_user_id": string | null,
"claim_code": string | null,
"claimed_at": string | null,
"created_at": string,
"display_name": string,
"dupr_id": string | null,
"dupr_rating": number | null,
"elo": number | null,
"games_total": number,
"hide_from_leaderboards": boolean,
"id": string,
"is_walk_in": boolean,
"merged_into": string | null,
"self_rating": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "players"
        isOneToOne: true
        isSetofReturn: false
      } },
"get_my_stacks":
{ Args: { "session": string }; Returns: Json
                           },
"get_session_leaderboard":
{ Args: { "category"?: string,"session": string }; Returns: {
              "current_streak": number,"display_name": string,"distinct_partners": number,"games": number,"is_me": boolean,"is_walk_in": boolean,"longest_streak": number,"losses": number,"point_diff": number,"rank": number,"win_pct": number,"wins": number
            }[]
                           },
"is_session_member":
{ Args: { "session": string }; Returns: boolean
                           },
"is_venue_owner":
{ Args: { "venue": string }; Returns: boolean
                           },
"is_venue_staff":
{ Args: { "venue": string }; Returns: boolean
                           },
"join_session":
{ Args: { "display_name": string,"dupr_rating"?: number,"self_rating"?: number,"token": string }; Returns: {
              "added_by_staff": boolean,
"break_started_at": string | null,
"court_tag_pref": string | null,
"created_at": string,
"games_played": number,
"id": string,
"idle_prompted_at": string | null,
"joined_at": string,
"kicked_at": string | null,
"left_at": string | null,
"no_show_count": number,
"player_id": string,
"rating_changed_at": string | null,
"session_id": string,
"sit_outs_in_a_row": number,
"status": Database["public"]['Enums']["player_status"],
"wait_since": string
            }
                          SetofOptions: {
        from: "*"
        to: "session_players"
        isOneToOne: true
        isSetofReturn: false
      } },
"join_stack":
{ Args: { "code": string,"session": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"leave_stack":
{ Args: { "stack": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"public_session_board":
{ Args: { "session": string }; Returns: Json
                           },
"report_score":
{ Args: { "a": number,"b": number,"match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"resolve_join_token":
{ Args: { "token": string }; Returns: {
              "session_id": string,"status": Database["public"]['Enums']["session_status"],"venue_rating_mode": Database["public"]['Enums']["rating_mode"]
            }[]
                           },
"rotate_join_token":
{ Args: { "grace_minutes"?: number,"session": string,"ttl_minutes"?: number }; Returns: string
                           },
"session_venue":
{ Args: { "session": string }; Returns: string
                           },
"set_my_court_tag_pref":
{ Args: { "session": string,"tag": string }; Returns: string
                           },
"set_my_status":
{ Args: { "session": string,"status": Database["public"]['Enums']["player_status"] }; Returns: {
              "added_by_staff": boolean,
"break_started_at": string | null,
"court_tag_pref": string | null,
"created_at": string,
"games_played": number,
"id": string,
"idle_prompted_at": string | null,
"joined_at": string,
"kicked_at": string | null,
"left_at": string | null,
"no_show_count": number,
"player_id": string,
"rating_changed_at": string | null,
"session_id": string,
"sit_outs_in_a_row": number,
"status": Database["public"]['Enums']["player_status"],
"wait_since": string
            }
                          SetofOptions: {
        from: "*"
        to: "session_players"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_add_walk_in":
{ Args: { "dupr_rating"?: number,"name": string,"rating": number,"session": string }; Returns: {
              "claim_code": string,"player_id": string
            }[]
                           },
"staff_approve_stack":
{ Args: { "stack": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_check_in":
{ Args: { "match": string,"player": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_check_in_all":
{ Args: { "match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_confirm_score":
{ Args: { "match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_decline_stack":
{ Args: { "stack": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_disband_stack":
{ Args: { "stack": string }; Returns: {
              "approved_at": string | null,
"approved_by": string | null,
"code": string,
"created_at": string,
"created_by": string | null,
"ended_at": string | null,
"games_played": number,
"id": string,
"kind": Database["public"]['Enums']["stack_kind"],
"match_id": string | null,
"session_id": string,
"status": Database["public"]['Enums']["stack_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "stacks"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_end_match":
{ Args: { "a"?: number,"b"?: number,"match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_kick":
{ Args: { "player": string,"session": string }; Returns: {
              "added_by_staff": boolean,
"break_started_at": string | null,
"court_tag_pref": string | null,
"created_at": string,
"games_played": number,
"id": string,
"idle_prompted_at": string | null,
"joined_at": string,
"kicked_at": string | null,
"left_at": string | null,
"no_show_count": number,
"player_id": string,
"rating_changed_at": string | null,
"session_id": string,
"sit_outs_in_a_row": number,
"status": Database["public"]['Enums']["player_status"],
"wait_since": string
            }
                          SetofOptions: {
        from: "*"
        to: "session_players"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_merge_players":
{ Args: { "from_player": string,"into_player": string }; Returns: {
              "auth_user_id": string | null,
"claim_code": string | null,
"claimed_at": string | null,
"created_at": string,
"display_name": string,
"dupr_id": string | null,
"dupr_rating": number | null,
"elo": number | null,
"games_total": number,
"hide_from_leaderboards": boolean,
"id": string,
"is_walk_in": boolean,
"merged_into": string | null,
"self_rating": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "players"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_resolve_dispute":
{ Args: { "a": number,"b": number,"match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_session_roster":
{ Args: { "session": string }; Returns: {
              "added_by_staff": boolean,"break_started_at": string,"claim_code": string,"claimed": boolean,"display_name": string,"dupr_rating": number,"games_played": number,"idle_prompted_at": string,"is_walk_in": boolean,"joined_at": string,"kicked_at": string,"left_at": string,"no_show_count": number,"player_id": string,"rating_changed_at": string,"self_rating": number,"sit_outs_in_a_row": number,"status": Database["public"]['Enums']["player_status"],"wait_since": string
            }[]
                           },
"staff_set_player_status":
{ Args: { "player": string,"session": string,"status": Database["public"]['Enums']["player_status"] }; Returns: {
              "added_by_staff": boolean,
"break_started_at": string | null,
"court_tag_pref": string | null,
"created_at": string,
"games_played": number,
"id": string,
"idle_prompted_at": string | null,
"joined_at": string,
"kicked_at": string | null,
"left_at": string | null,
"no_show_count": number,
"player_id": string,
"rating_changed_at": string | null,
"session_id": string,
"sit_outs_in_a_row": number,
"status": Database["public"]['Enums']["player_status"],
"wait_since": string
            }
                          SetofOptions: {
        from: "*"
        to: "session_players"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_stack_requests":
{ Args: { "session": string }; Returns: Json
                           },
"staff_substitute":
{ Args: { "in_player"?: string,"match": string,"out_player": string,"out_status"?: Database["public"]['Enums']["player_status"] }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_undo_last":
{ Args: { "session": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"staff_void_match":
{ Args: { "match": string }; Returns: {
              "called_at": string,
"confirmed_at": string | null,
"confirmed_by": string | null,
"confirmed_via": string | null,
"court_id": string,
"created_at": string,
"ended_at": string | null,
"engine_score": number | null,
"id": string,
"reported_by": string | null,
"score_a": number | null,
"score_b": number | null,
"session_id": string,
"source": string,
"started_at": string | null,
"status": Database["public"]['Enums']["match_status"]
            }
                          SetofOptions: {
        from: "*"
        to: "matches"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_my_rating":
{ Args: { "dupr_rating"?: number,"self_rating"?: number,"session": string }; Returns: {
              "auth_user_id": string | null,
"claim_code": string | null,
"claimed_at": string | null,
"created_at": string,
"display_name": string,
"dupr_id": string | null,
"dupr_rating": number | null,
"elo": number | null,
"games_total": number,
"hide_from_leaderboards": boolean,
"id": string,
"is_walk_in": boolean,
"merged_into": string | null,
"self_rating": number | null
            }
                          SetofOptions: {
        from: "*"
        to: "players"
        isOneToOne: true
        isSetofReturn: false
      } }
          }
          Enums: {
            "match_status": "called"|"in_progress"|"completed"|"cancelled"|"disputed","matching_preset": "fair"|"balanced"|"social"|"custom","player_status": "ready"|"called"|"on_court"|"break"|"left","rating_mode": "internal"|"dupr","session_status": "draft"|"live"|"paused"|"ended","stack_kind": "group"|"pair","stack_status": "forming"|"pending_approval"|"active"|"playing"|"completed"|"cancelled"|"declined","staff_role": "owner"|"organizer"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "match_status": ["called", "in_progress", "completed", "cancelled", "disputed"],"matching_preset": ["fair", "balanced", "social", "custom"],"player_status": ["ready", "called", "on_court", "break", "left"],"rating_mode": ["internal", "dupr"],"session_status": ["draft", "live", "paused", "ended"],"stack_kind": ["group", "pair"],"stack_status": ["forming", "pending_approval", "active", "playing", "completed", "cancelled", "declined"],"staff_role": ["owner", "organizer"]
          }
        }
} as const
