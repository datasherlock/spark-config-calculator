# MIT License
#
# Copyright (c) 2024 www.jeromerajan.com
#
# Author: Jerome Rajan
# Created: 2024
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.


from elements.executor import SparkExecutorConfig
from utils.utils import *
import streamlit as st
import math
import copy
import random


def main():
    set_page_header_format()

    left, middle, right = st.columns([0.3, 0.4, 0.25])
    left_container = left.container(border=True)
    right_container = right.container(border=True)
    middle_container = middle.container(border=True)

    with left_container:
        cluster, node, executor = st.tabs(["Cluster Configuration", "Node Configuration", "Executor Configuration"])

        # Original configuration
        executor_obj = SparkExecutorConfig(cluster, node, executor)
        executor_obj.configure_cluster()  # Configures cluster settings
        executor_obj.configure_node()  # Configures node settings
        executor_obj.configure_executor()  # Configures executor settings

        executor_obj.calculate_recommendations()
        revised_executor_obj = copy.deepcopy(executor_obj)

    st.markdown("""---""")

    with middle_container:
        # Display the checkbox based on the capacity scheduler used
        revise_recommended_configurations = st.checkbox("Tune Recommended Configurations?")

        if revise_recommended_configurations:
            revised_memory_column, revised_num_executors_column = st.columns([0.5, 0.5])
            with revised_memory_column:
                revised_spark_onheap_memory_raw = st.text_input("Revised spark.executor.memory", value=str(executor_obj.spark_onheap_memory) + 'm')
                revised_spark_onheap_memory = convert_to_megabytes(revised_spark_onheap_memory_raw)
            with revised_num_executors_column:
                revised_spark_num_executors = int(st.number_input("Revised spark.num.executors", value=executor_obj.spark_max_num_executors))

            revised, results = st.tabs(["Revised Configurations", "Recommended configurations"])
            # Calculate recommendations for original configuration
            #executor_obj.calculate_recommendations(results)
            #revised_executor_obj = copy.deepcopy(executor_obj)
            revised_executor_obj.spark_onheap_memory = revised_spark_onheap_memory
            revised_executor_obj.calculate_recommendations(custom_spark_num_executors=revised_spark_num_executors, revised=True)
        else:
            results, revised = st.tabs(["Recommended configurations", " "])
            # Calculate recommendations for original configuration
            #executor_obj.calculate_recommendations(results)

        # Display original recommendations
        if executor_obj.df is not None:
            with results:

                submit_job_button = display_utilisation_scorecard(
                    total_yarn_memory_mb=executor_obj.total_yarn_memory_mb,
                    total_memory_utilised=executor_obj.total_memory_utilised,
                    total_cores_utilised=executor_obj.total_cores_utilised,
                    total_physical_cores=executor_obj.total_physical_cores, key="default")

                write_dataframe(executor_obj.df)

                if submit_job_button:
                    job_submission_display_tabs(executor_obj.df, executor_obj.cluster_name, executor_obj.region)

        # Revised configuration
        if revise_recommended_configurations:
            # revised_executor_obj = copy.deepcopy(executor_obj)

            with revised:
                # Display revised recommendations

                # revised_executor_obj.configure_executor()  # Use the
                # revised spark_onheap_memory

                # Calculate recommendations for revised configuration
                #revised_executor_obj.calculate_recommendations(revised=True)

                if revised_executor_obj.df is not None:

                    submit_job_button_rev = display_utilisation_scorecard(
                        total_yarn_memory_mb=revised_executor_obj.total_yarn_memory_mb,
                        total_memory_utilised=revised_executor_obj.total_memory_utilised,
                        total_cores_utilised=revised_executor_obj.total_cores_utilised,
                        total_physical_cores=revised_executor_obj.total_physical_cores, key="revised")
                    write_dataframe(revised_executor_obj.df)
                    if submit_job_button_rev:
                        # Handle revised job submission logic here
                        job_submission_display_tabs(revised_executor_obj.df, revised_executor_obj.cluster_name,
                                                    revised_executor_obj.region)

    with (right_container):
        st.subheader("Is that enough?")
        # Initialize session state for selectbox and textbox
        if 'select_source_type' not in st.session_state:
            st.session_state.select_source_type = "-- Select Type --"

        input_data_size_raw = st.text_input("What is the total size of the data you are going to process?", value='1t',
                                            help='e.g. 2048m, 2g, 1t, 1p',
                                            on_change=lambda: st.session_state.update(
                                                {'select_source_type': "-- Select Type --"}))

        disk_spill_sensitivity_factor = st.number_input(
            "What percentage of the input volume are you willing to spill to disk",
            help="""You can start with 0-10% for very performance sensitive workloads and tune upwards for general workloads""", min_value=0, max_value=100, value=10, step=10) / 100

        input_data_size = convert_to_megabytes(input_data_size_raw)

        input_data_size_in_memory = input_data_size * (1 - disk_spill_sensitivity_factor)

        tasks_to_core_ratio = st.slider("The Tasks/Partitions to Executor Cores Ratio you are aiming for",  1, 1, 4,
                                        help="""
                        - If there is no skewness between the partitions, then set this ratio to 1 so that there are exactly as many tasks as there are cores
                        - If you expect skewness or you you have an over-provisioned cluster or there are other unknowns that may cause some partitions or tasks
                        to finish earlier than others, then increase the ratio beyond 1.    
                        - A higher ratio also means you can aim for smaller partitions which help in further balancing skewness at the cost of some scheduling overheads
                        - **Optimal Ratio Range:** It is recommended to maintain a partition-to-core ratio between 2 and 4 for optimal performance. 
                        Ratios outside this range can lead to potential performance issues:
                        - **Ratio Below 2:** A ratio below 2 may indicate that there are too few partitions relative to the available cores. 
                        This can result in under-utilization of the cluster's resources, causing tasks to complete more slowly due to insufficient parallelism.
                        - **Ratio Above 4:** A ratio above 4 suggests there are too many partitions relative to the available cores. 
                        This could lead to excessive task scheduling overhead, increased I/O operations, and inefficient resource utilization.
                        
                        | **Metric**                | **2 Tasks per Core**             | **>2 and <4 Tasks per Core**             |
                        |---------------------------|----------------------------------|----------------------------------|
                        | **Parallelism**            | Moderate parallelism, fewer tasks | Higher parallelism, more tasks   |
                        | **Task Size**              | Larger tasks, fewer partitions   | Smaller tasks, more partitions   |
                        | **Scheduling Overhead**    | Lower                           | Higher                          |
                        | **Fault Tolerance**        | Fewer tasks to retry if one fails | More granular recovery           |
                        | **Load Balancing**         | Moderate                        | Better for uneven workloads      |
                        | **Resource Utilization**   | Efficient for CPU-heavy jobs     | Better for IO-bound jobs         |
""")

        target_partition_size = input_data_size / (revised_executor_obj.total_cores_utilised * tasks_to_core_ratio)
        max_partition_size_mb = 1024 # Since recommended max partition size is 1GB

        # Calculate additional executors required if the target partition size exceeds the threshold
        if target_partition_size > max_partition_size_mb:
            # Additional executors required to bring the partition size under the threshold
            additional_executors = max(0, math.ceil(input_data_size / (max_partition_size_mb * tasks_to_core_ratio)/revised_executor_obj.spark_executor_cores) - revised_executor_obj.spark_max_num_executors)
        else:
            additional_executors = 0

        additional_workers_required = math.ceil(additional_executors / revised_executor_obj.num_executors_per_node)

        recommended_executor_memory = target_partition_size*revised_executor_obj.spark_executor_cores / \
                                      (revised_executor_obj.spark_memory_fraction*(1 - revised_executor_obj.spark_executor_memory_overhead_percent))
        print(revised_executor_obj.spark_executor_memory_overhead_percent)


        st.info(f"""Recommended Executor Memory = {round(recommended_executor_memory,2)}m""")



        with st.expander("Expand to understand your partitions better"):
            st.info(f"""
                - The configurations allow you to have a maximum of {revised_executor_obj.spark_max_num_executors} executors without queuing
                - Which gives you a maximum total of {revised_executor_obj.total_cores_utilised} executor cores
                - As a rule of thumb, to keep the CPU busy in scenarios where partitions are uneven, we should aim for tasks as many as 2-4 times the number of cores
                - So, `target partition count` = {revised_executor_obj.total_cores_utilised}*{tasks_to_core_ratio} = {revised_executor_obj.total_cores_utilised * tasks_to_core_ratio} partitions
                - The total volume is {input_data_size} MB
                - So, `Recommended target partition size` = {input_data_size} / {revised_executor_obj.total_cores_utilised} / {tasks_to_core_ratio} = {target_partition_size} MB
                - If the Recommended Target partition size calculated above is greater than 1 GB, it means that your cluster is underpowered and may need more cores
                - Recommended executors to add = {additional_executors} executors
                - Recommended workers to add = {additional_workers_required} workers to avoid queuing 
                - If your sources are file objects, you can set `spark.sql.files.maxPartitionBytes` to somewhere close to {math.ceil(input_data_size / (revised_executor_obj.total_cores_utilised * tasks_to_core_ratio))} MB
        """)
        # Initialize session state variables if not already present
        if 'file_type_workbook' not in st.session_state:
            st.session_state['file_type_workbook'] = {
                'clicked': False,
                'max_partition_bytes': None,
                'file_sizes': []
            }

        # Define a function to set clicked to True when a source is selected
        def set_clicked_true():
            st.session_state.file_type_workbook['clicked'] = True

        # Select the type of source
        source_type = st.selectbox(
            "Select type of source",
            ["-- Select Type --", "File", "BigQuery"],
            on_change=set_clicked_true,
            key="select_source_type"
        )

        # Logic based on source_type
        if source_type == "-- Select Type --":
            pass
        elif source_type == "File":
            if st.session_state.file_type_workbook['clicked']:
                # Assuming executor_obj and input_data_size_in_memory are already defined elsewhere
                # You can use them here as part of your calculation
                file_type_workbook(executor_obj, input_data_size_in_memory)

            file_sizes = st.session_state.file_type_workbook['file_sizes']
            max_partition_bytes = st.session_state.file_type_workbook['max_partition_bytes']
            # Calculate the safe partition size based on memory fraction
            safe_partition_size = (executor_obj.spark_memory_fraction * executor_obj.spark_onheap_memory * 1024 * 1024) / executor_obj.spark_executor_cores

            if max_partition_bytes > safe_partition_size:
                st.warning(f"""The value of `spark.sql.files.maxPartitionBytes` is higher than the safe partition size of {safe_partition_size} bytes. Please reduce the value""")

            # Determine the final partition size considering both max_partition_bytes and executor memory
            final_max_partition_size = min(max_partition_bytes, safe_partition_size) / 1024 / 1024

            # Calculate the number of partitions per file
            partitions_per_file = [math.ceil(file_size / final_max_partition_size) for file_size in file_sizes]

            # Total partitions
            num_partitions_for_read = sum(partitions_per_file)
            partition_core_ratio = num_partitions_for_read / executor_obj.total_cores_utilised

            recommended_node_count_range = math.ceil((num_partitions_for_read / 4)) - executor_obj.total_cores_utilised
            # print(recommended_node_count_range)
            recommended_node_count = recommended_node_count_range

            if partition_core_ratio < 2 or partition_core_ratio > 4:
                st.warning(
                    f"""
                    Warning: The current partition-to-core ratio is {partition_core_ratio:.2f}. 
                    This ratio indicates that there are {num_partitions_for_read} partitions relative to the 
                    {executor_obj.total_cores_utilised} available cores. The recommended range is 2 - 4. 
                                         
                    **Action Required:** 
                    Please consider adjusting the number of input files, the size of each partition (`spark.sql.files.maxPartitionBytes`), 
                    or the cluster configuration (e.g., the number of cores) to bring this ratio within the recommended range. 
                    This adjustment will help ensure that your Spark job runs efficiently, fully utilizing the available resources 
                    without incurring unnecessary overhead. Else, consider adding at least {recommended_node_count + 4}  
                    cores to the cluster. """)
            else:
                st.info(
                    f"""The current partition-to-core ratio is {partition_core_ratio:.2f} which is within the recommended range""")

            with st.expander("Click here to read more"):
                st.info(f"""
                        - With an executor memory of {executor_obj.spark_onheap_memory}m and a memory fraction of {executor_obj.spark_memory_fraction}, the maximum
                        volume that partitions can fit into is {(executor_obj.spark_memory_fraction * executor_obj.spark_onheap_memory)}m.
                        But since each executor has {executor_obj.spark_executor_cores} cores, each core will be assigned one partition or task. Therefore, the maximum size of
                        a single partition will be {safe_partition_size/1024/1024}m.
                        - For your file source, you have set spark.sql.files.maxPartitionBytes to {max_partition_bytes} bytes 
                        - So the size of your partition will be the smaller of the two which is {final_max_partition_size}m
                        
                    
                    """)
        else:
            db_bigquery_workbook(executor_obj, input_data_size_in_memory)
            st.info(f"""You have about {executor_obj.total_cores_utilised} cores in your cluster and it is recommended to have each core assigned 2-4 partitions. When reading 
            {input_data_size_raw} from the DB, 
             set the partition count between {executor_obj.total_cores_utilised * 2} to {executor_obj.total_cores_utilised * 4} while reading. """)

        if_joins = st.radio("Do you have any complex joins or aggregations that result in shuffling?",
                            options=["Yes", "No"])
        if_cache = st.radio("Are you caching or persisting data?", options=["Yes", "No"])
        if_others = st.radio("Does your job have multiple reshuffling operations or is very complex overall?",
                             options=["Yes", "No"])

        if_join_factor = 1.2 if if_joins == "Yes" else 0
        if_cache_factor = 0.4 if if_cache == "Yes" else 0
        if_others_factor = 0.4 if if_others == "Yes" else 0
        complexity_factor = if_join_factor + if_cache_factor + if_others_factor + 1

        try:
            exp_num_executors = revised_executor_obj.spark_max_num_executors if revise_recommended_configurations else executor_obj.spark_max_num_executors
            exp_spark_executor_memory = revised_executor_obj.spark_onheap_memory if revise_recommended_configurations else executor_obj.spark_onheap_memory

        except:
            exp_num_executors = executor_obj.spark_max_num_executors
            exp_spark_executor_memory = executor_obj.spark_onheap_memory

        print(f"input_data_size_in_memory = {input_data_size_in_memory}")
        print(f"exp_num_executors = {exp_num_executors}")
        print(f"exp_spark_executor_memory = {exp_spark_executor_memory}")

        if math.ceil((input_data_size_in_memory / exp_num_executors) * complexity_factor * (
                1 + executor_obj.spark_executor_memory_overhead_percent)) > exp_spark_executor_memory*executor_obj.spark_memory_fraction:
            st.warning(f"""
            - Ideally, we should aim for the partitions to fit into the execution memory area of the executor. This is the Execution Memory + Storage Memory governed by `spark.memory.fraction`
            - You are working with insufficient cluster capacity and run the risk of poor performance because of high disk IO
            or job failures due to frequent OOMs. Your workloads requires approx {math.ceil((input_data_size_in_memory / exp_num_executors) * complexity_factor * (
                    1 + executor_obj.spark_executor_memory_overhead_percent)) / 1024:.2f}g per executor but your executor only has 
            {exp_spark_executor_memory*executor_obj.spark_memory_fraction / 1024:.2f}g which is the `spark.memory.fraction` where the partition can be cached, persisted or stored in DFs.
            - Also consider increasing the Spark Overhead memory if your executor size starts becoming bigger to avoid risk of OOM errors.
            """)
        else:
            st.info(f"""Your cluster size is sufficient""")

        # workload_details_explanation(complexity_factor, executor_obj, exp_num_executors, input_data_size_in_memory)

        learn_more_button_col, onheap_button_col = st.columns(2)

        if learn_more_button_col.button("Click To Learn More"): workload_details_explanation(complexity_factor,
                                                                                             executor_obj,
                                                                                             exp_num_executors,
                                                                                             input_data_size_in_memory / 1024)
        onheap_button = onheap_button_col.button("Onheap Memory Split")
        if onheap_button:
            try:
                revised_executor_obj.memory_breakdown_guidance()
            except UnboundLocalError as e:
                executor_obj.memory_breakdown_guidance()

    set_footer()





if __name__ == "__main__":
    main()
