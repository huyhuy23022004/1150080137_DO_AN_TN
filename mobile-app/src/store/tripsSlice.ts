import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import { tripsApi } from '../api/endpoints/trips';
import { getErrorMessage } from '../api/errors';
import { toVietnamDateString } from '../utils/datetime';
import type { Trip, TripSearchParams, TripSearchResult } from '../types/trip';
import type { RootState } from './index';

type SearchQuery = Omit<TripSearchParams, 'page'> &
  Required<Pick<TripSearchParams, 'tinh_di' | 'tinh_den' | 'ngay'>>;

interface TripsState {
  items: Trip[];
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  isLoadingMore: boolean;
  error: string | null;
  loadMoreError: string | null;
  searchRequestId: string | null;
  loadMoreRequestId: string | null;
  lastQuery: SearchQuery;
  meta: TripSearchResult['meta'];
}

const defaultLimit = 20;
const firstPage = { page: 1, limit: defaultLimit, total: 0, total_pages: 1 };

function searchQuery(params: TripSearchParams): SearchQuery {
  return {
    tinh_di: params.tinh_di?.trim() ?? '',
    tinh_den: params.tinh_den?.trim() ?? '',
    ngay: params.ngay ?? '',
    ...(params.ma_tuyen !== undefined && { ma_tuyen: params.ma_tuyen }),
    ...(params.limit !== undefined && { limit: params.limit }),
  };
}

function sameQuery(first: SearchQuery, second: SearchQuery): boolean {
  return first.tinh_di === second.tinh_di &&
    first.tinh_den === second.tinh_den &&
    first.ngay === second.ngay &&
    first.ma_tuyen === second.ma_tuyen &&
    (first.limit ?? defaultLimit) === (second.limit ?? defaultLimit);
}

const initialState: TripsState = {
  items: [],
  status: 'idle',
  isLoadingMore: false,
  error: null,
  loadMoreError: null,
  searchRequestId: null,
  loadMoreRequestId: null,
  lastQuery: searchQuery({ ngay: toVietnamDateString() }),
  meta: firstPage,
};

export const searchTrips = createAsyncThunk<
  TripSearchResult,
  TripSearchParams,
  { rejectValue: string }
>('trips/search', async (params, { rejectWithValue }) => {
  try {
    return await tripsApi.search(searchQuery(params));
  } catch (error) {
    return rejectWithValue(getErrorMessage(error));
  }
});

export const loadMoreTrips = createAsyncThunk<
  TripSearchResult,
  string,
  { state: Pick<RootState, 'trips'>; rejectValue: string }
>('trips/loadMore', async (searchRequestId, { getState, requestId, rejectWithValue }) => {
  const { trips } = getState();
  if (trips.searchRequestId !== searchRequestId || trips.loadMoreRequestId !== requestId) {
    return rejectWithValue('Lượt tìm chuyến đã thay đổi.');
  }

  try {
    return await tripsApi.search({
      ...trips.lastQuery,
      page: trips.meta.page + 1,
      limit: trips.meta.limit,
    });
  } catch (error) {
    return rejectWithValue(getErrorMessage(error));
  }
}, {
  condition: (searchRequestId, { getState }) => {
    const { trips } = getState();
    return trips.searchRequestId === searchRequestId &&
      trips.status === 'succeeded' &&
      !trips.isLoadingMore &&
      trips.meta.page < trips.meta.total_pages;
  },
});

const tripsSlice = createSlice({
  name: 'trips',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(searchTrips.pending, (state, action) => {
        const query = searchQuery(action.meta.arg);
        const keepItems = sameQuery(query, state.lastQuery);
        if (!keepItems) {
          state.items = [];
        }

        state.status = 'loading';
        state.error = null;
        state.loadMoreError = null;
        state.isLoadingMore = false;
        state.searchRequestId = action.meta.requestId;
        state.loadMoreRequestId = null;
        state.lastQuery = query;
        state.meta = {
          ...firstPage,
          limit: query.limit ?? defaultLimit,
          total: keepItems ? state.meta.total : 0,
        };
      })
      .addCase(searchTrips.fulfilled, (state, action) => {
        if (state.searchRequestId !== action.meta.requestId) {
          return;
        }
        state.status = 'succeeded';
        state.items = action.payload.items;
        state.meta = action.payload.meta;
      })
      .addCase(searchTrips.rejected, (state, action) => {
        if (state.searchRequestId !== action.meta.requestId) {
          return;
        }
        state.status = 'failed';
        state.error = action.payload ?? 'Không thể tải danh sách chuyến xe.';
      })
      .addCase(loadMoreTrips.pending, (state, action) => {
        state.loadMoreRequestId = action.meta.requestId;
        state.isLoadingMore = true;
        state.loadMoreError = null;
      })
      .addCase(loadMoreTrips.fulfilled, (state, action) => {
        if (state.loadMoreRequestId !== action.meta.requestId) {
          return;
        }
        state.loadMoreRequestId = null;
        state.isLoadingMore = false;

        if (action.payload.meta.page !== state.meta.page + 1) {
          state.loadMoreError = 'Không thể tải đúng trang chuyến xe.';
          return;
        }

        const existing = new Set(state.items.map((trip) => trip.ma_chuyen));
        for (const trip of action.payload.items) {
          if (!existing.has(trip.ma_chuyen)) {
            existing.add(trip.ma_chuyen);
            state.items.push(trip);
          }
        }
        state.meta = action.payload.meta;
      })
      .addCase(loadMoreTrips.rejected, (state, action) => {
        if (state.loadMoreRequestId !== action.meta.requestId) {
          return;
        }
        state.loadMoreRequestId = null;
        state.isLoadingMore = false;
        state.loadMoreError = action.payload ?? 'Không thể tải thêm chuyến xe.';
      });
  },
});

export const selectTrips = (state: RootState) => state.trips;

export default tripsSlice.reducer;
